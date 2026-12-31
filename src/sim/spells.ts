import { patchAtLeast } from "../patches";
import type { AbilityDef, AbilityLevel, BuffFx } from "../data/abilities";
import { miscGame } from "../data/gameplayConstants";
import { resistsLikeHero } from "./targeting";
import { corpseNeed, corpseReach } from "./corpses";
import { slowedAttack, slowedMove, STACK_KILLUNIT } from "./orbs";
import { snapBody } from "./orient";
import type { SimUnit, SimBuff, BuffKind, ClaimedCorpse, CorpseClaim, EffectAnim, LavaSplit } from "./world";

// Spell effect handlers, dispatched on an ability's base `code` (data/abilities).
// This is the modular seam: the sim executes a cast by looking up the handler for
// the ability's `code`, so a custom map's ability that copies a standard one runs
// the same behaviour with the map's own numbers. Adding a spell = one entry here
// + a KNOWN_ABILITIES row; no other engine changes.
//
// Handlers are pure effect appliers over a small SpellApi (below). Whether the
// effect is delivered instantly or by a travelling missile is decided by the
// caller (world.ts, from the ability's missileArt) — the handler is the same.

/** The buffs of a Phase Shift (`Apsh`): who wears them is out of existence, and not drawn. */
export const PHASE_SHIFT_GROUP = "Apsh";

/** What a handler can do to the world. Implemented by SimWorld. */
/** The two things a one-shot effect may ask for beyond where and how long: `sound` plays the
 *  WAV that ships beside the model (a Death Coil's `DeathCoilSpecialArt1.wav` — the renderer
 *  resolves it off the art exactly as a cast sound is, see mapViewer's `fx.sound`), and `anim`
 *  picks the clip — `stand` for a model whose whole show is its Stand rather than a Birth,
 *  reaped when that clip ends (`life` 0). */
export interface EffectOpts {
  sound?: boolean;
  anim?: EffectAnim;
  /** Seen by every player, fog or no fog — see SimSpellEffect.global. */
  global?: boolean;
  /** Fire the model's own SND events as its clip passes them — see SimSpellEffect.events. */
  events?: boolean;
  /** Heard and not drawn: a model the target already wears — see SimSpellEffect.soundOnly. */
  soundOnly?: boolean;
  /** Seconds before the effect is played at all (a flare's `Fla2` "Effect Delay"). */
  delay?: number;
  /** Height above the ground it is played at (Sentinel's owl, `DataC` "Hovering Height"). */
  z?: number;
  /** A number to end it by before its `life` is out — see SimSpellEffect.key. */
  key?: number;
}

export interface SpellApi {
  rng(): number;
  getUnit(id: number): SimUnit | undefined;
  /** Live units whose collision hull is within `radius` of a point. */
  unitsInArea(x: number, y: number, radius: number): SimUnit[];
  hostile(a: SimUnit, b: SimUnit): boolean;
  /** Same team (friendly). */
  ally(a: SimUnit, b: SimUnit): boolean;
  /** Does `t`'s Spell Shield eat this caster's spell? SPENDS it. For a handler that reaches a body
   *  the spell was not aimed at, or that goes on after a block (SimWorld.consumeSpellShield). */
  shielded(caster: SimUnit, t: SimUnit): boolean;
  /** common.j's UNIT_TYPE_UNDEAD: the unit's UnitBalance `type` CLASSIFICATION (as a script's
   *  `UnitAddType`/`UnitRemoveType` left it), NOT its race — what Holy Light and Death Coil's
   *  polarity asks (issue #352; the same reading as targetRules' `undead` rule). */
  undead(u: SimUnit): boolean;
  /** Does this ability's own Targets Allowed (`targs1`) admit this unit as a KIND — air,
   *  ground, structure, organic, hero, ancient? The one place that question is answered
   *  (World.targsAdmit), shared with single-target casts, spell fields and orbs, so a
   *  handler never has to hand-write `if (t.flying) continue` and get it wrong. */
  admits(def: AbilityDef, target: SimUnit): boolean;
  /** …and by ALLEGIANCE — `self`, `friend`, `allies`, `enemy` (World.allegianceAdmits). What lets
   *  a map narrow a stock area ability to its caster alone: Extreme Candy War's Boots of Haste are
   *  the Scroll of Speed with Targets Allowed = `self`. */
  allows(caster: SimUnit, def: AbilityDef, target: SimUnit): boolean;
  /**
   * Launch a travelling WAVE from the caster toward (tx,ty): `dist` far, `halfWidth` to
   * either side. Each unit the front sweeps over gets the handler called again with
   * `ctx.targetId` set and `ctx.wave` holding the remaining damage budget — so the spell
   * lands ON a unit when the wave actually reaches it, which is the whole point.
   *
   * The wave shows itself one of two ways, and the ability's own row decides which:
   *   • as the ability's `Missileart`, carried along the line (Shock Wave, Carrion Swarm,
   *     Breath of Fire — the missile IS the spell), at the row's own `Missilespeed`;
   *   • as a `trail` of one-shot effects dropped every `step` units (Impale, whose art is
   *     a row of tendrils bursting out of the ground, not a projectile).
   * `speed` overrides `Missilespeed` for a wave whose row states its pace some other way
   * (Impale's `DataB` is "Wave Time (seconds)" for the whole `DataA` distance).
   *
   * Returns false when the ability has NEITHER — nothing to draw, so the handler should
   * sweep the line instantly instead.
   */
  launchWave(caster: SimUnit, def: AbilityDef, rank: number, opts: WaveOptions): boolean;
  /** Deal spell damage (armour is NOT applied to most spell damage in WC3). */
  /** What the blow came to is handed back (a hero's resistance taken off), for a wave's cap. */
  spellDamage(target: SimUnit, amount: number, sourceId: number): number;
  /** Hurl a unit off the ground for `air` seconds, and `amount` of spell damage as it comes down
   *  (SimWorld.falls). Untouchable up there, unless `open`: then it can be struck and hurt, though
   *  still not aimed at by a spell. */
  hurl(target: SimUnit, air: number, amount: number, sourceId: number, open?: boolean): void;
  /** A 0-damage hit that fires the damage events and does nothing else — the ones Storm Bolt
   *  and Firebolt send beside their real hit (SimWorld.zeroHit; Facts Megathread fact 37). */
  eventHit(target: SimUnit, sourceId: number): void;
  /** One link of a chain, to land `delay` seconds from now (SimWorld.landChainLink). */
  chainLink(caster: SimUnit, target: SimUnit, delay: number, link: { damage?: number; heal?: number; art?: string }): void;
  spellHeal(target: SimUnit, amount: number): void;
  applyBuff(target: SimUnit, buff: SimBuffInit): void;
  /** Remove timed (dispellable) buffs from a unit (Dispel Magic, etc.). */
  /** `only`: take nothing but what helps the bearer, or what harms it (Abolish Magic). */
  dispel(target: SimUnit, only?: "positive" | "negative"): void;
  /** Does it wear anything such a dispel would take (`wearsDispellable`)? `ours`: the harmful half. */
  dispellable(target: SimUnit, ours: boolean): boolean;
  /** Can the caster's side see this spot now? What Chain Lightning and Fan of Knives ask. */
  sees(caster: SimUnit, x: number, y: number): boolean;
  /** Is `t` invisible (faded, melded, burrowed) with no True Sight of the caster's side on it? */
  undetected(caster: SimUnit, t: SimUnit): boolean;
  /** Throw `def`'s `Missileart` at `target`, dealing `damage` spell damage where it arrives and
   *  nothing else — one knife of a fan. It is lost as any spell missile is (missileDisjointed). */
  throwBlade(caster: SimUnit, target: SimUnit, def: AbilityDef, rank: number, damage: number): void;
  /** An explosion's damage, which spell immunity does not stop: Kaboom, and Unstable Concoction,
   *  whose blast is cut by ARMOUR (`armoured`) instead of by the spell resistances. */
  blastDamage(t: SimUnit, amount: number, sourceId: number, armoured?: boolean): void;
  /** Take ONE named buff group off a unit and re-derive its stats — narrower than `dispel`,
   *  for a rule that ends a single effect and leaves everything else it wears alone
   *  (Starfall ending the Potion of Invulnerability, ITEM_INVULN_GROUP). */
  endBuffGroup(target: SimUnit, group: string): void;
  /** Throw `def`'s `Missileart` from `from` to `to` carrying nothing — the picture of magic being
   *  taken back to its taker (Devour Magic, Absorb Mana). */
  missileBack(from: SimUnit, to: SimUnit, def: AbilityDef): void;
  /** Ask the renderer to create a summoned/raised unit (deferred, like training).
   *  `art.summon` plays where the unit materializes; `art.unsummon` replaces it when its
   *  timer runs out or it is dismissed (see summonArt/unsummonArt).
   *  `atPoint` says (x, y) is a TARGETED point the unit must land ON — a ward goes where
   *  you clicked. Without it (x, y) is the caster's own position and the unit is placed a
   *  step in front of them, WC3-style (see MapViewerScene.summonSpot).
   *
   *  `bound` ties the summon's life to the caster's — it leaves when the caster does. Rare,
   *  and only for an ability that says so: the Avatar of Vengeance's Spirits last "50 seconds
   *  or until the avatar dies", while an Archmage's Water Elemental outlives him. */
  /** `cloakAfter`: the summon is an INVISIBLE ward, fading out that many seconds after it lands
   *  (SimWorld.cloakSummon). Omitted for everything that stays in plain sight.
   *  `tornado`: it is a Tornado's funnel, and what that makes of it is SimUnit.tornado. */
  /** Make room under a per-caster summon cap: kill this caster's oldest summons of these types
   *  until one more fits (see SimWorld.summonCapMake). */
  summonCapMake(casterId: number, typeIds: readonly string[], cap: number, incoming: number): void;
  /** Let a salvo of `count` rockets go at the circle, one at a time, and answer how long until the
   *  first of them LANDS — SimWorld.fireSalvo. */
  fireSalvo(caster: SimUnit, def: AbilityDef, x: number, y: number, area: number, count: number): number;
  /** Destroy `t` if it is an ILLUSION, and say whether it was one. Hex, Polymorph, Charm and
   *  Possession may all be cast at a copy, cost what they cost and leave nothing of it; nobody is
   *  credited with a kill ("Everything about Wand of Illusion", 0:20-0:45, 9:59, 10:20). The two
   *  drains do it a second into the beam (SimWorld.drainTransfer). */
  popIllusion(t: SimUnit): boolean;
  /** Throw a Pocket Factory at the spot — SimWorld.startFactory. */
  startFactory(caster: SimUnit, def: AbilityDef, rank: number, x: number, y: number): void;
  /** This unit has already gone off: its death sets off no second blast (SimWorld.deathBlast). */
  spendBlast(u: SimUnit): void;
  /** Take the caster off the field for `seconds`, his body out in `count` pieces (SimWorld.splitBody). */
  splitBody(caster: SimUnit, seconds: number, count: number): void;
  requestSummon(unitId: string, x: number, y: number, facing: number, owner: number, team: number, durationSec: number, sourceId: number, art?: { summon: string; unsummon: string }, atPoint?: boolean, bound?: boolean, cloakAfter?: number, tornado?: boolean, more?: SummonExtras): void;
  /**
   * TAKE up to `max` corpses within `radius` — the one door onto the corpse pool, shared by
   * every ability that spends bodies (see sim/corpses.ts for the family and the filter).
   *
   * Which bodies it may have comes off the ability's OWN row: `def.targetFlags` is `targs1`,
   * whose `friend`/`player` half is why Resurrection raises only your dead while Animate Dead
   * takes anyone's. `needsType = false` for a consumer that spends the body on something
   * other than rebuilding it (Cannibalize does not care what died).
   *
   * The bodies are marked spent before this returns — a corpse goes to exactly one caster.
   */
  claimCorpses(caster: SimUnit, def: AbilityDef, x: number, y: number, radius: number, max: number, o?: CorpseClaim): ClaimedCorpse[];
  /** Put a carrier's whole cargo back on the ground where it now stands ("Drop All Corpses").
   *  Returns how many bodies were dropped. */
  dropHeldCorpses(holderId: number, x: number, y: number): number;
  /** How many bodies a carrier is holding — what its Cargo Hold capacity is measured against. */
  heldCorpseCount(holderId: number): number;
  /** A carrier's corpse CAPACITY, read off its own Cargo Hold ability (`Amtc` DataA = 8 on
   *  the Meat Wagon). Looked up on the unit rather than passed in, because the ability that
   *  states the capacity is not the ability doing the loading. 0 = no hold at all. */
  cargoCapacity(unit: SimUnit): number;
  /** Make a corpse out of thin air, at a point, of a named unit type. Exhume Corpses is the
   *  only thing in the game that does this: a Meat Wagon with the upgrade grows a Crypt Fiend
   *  body in its own hold every 15 seconds, from nothing that ever died. */
  spawnCorpseOf(unitId: string, x: number, y: number, owner: number, heldBy?: number): void;
  /** …and the RAISE-AS-THEMSELVES half: stand claimed bodies back up as what they were.
   *
   *  Resurrection calls it bare and gives the unit back whole. Animate Dead passes `opts`,
   *  and what comes back is a SUMMON: a timed, optionally invulnerable SHELL that keeps its
   *  weapon and loses everything it knew. */
  raiseClaimed(taken: ClaimedCorpse[], owner: number, team: number, opts?: RaiseOptions): number;
  /** Spirit Link: mark `unit` as sharing `share` of its damage across the `group` unit ids
   *  for `durationSec`. Applied to every member so the split is symmetric. */
  linkSpirits(unit: SimUnit, group: number[], durationSec: number, share: number): void;
  /** Kodo Devour: `kodo` swallows `prey` (hidden inside, digested over time). */
  devour(kodo: SimUnit, prey: SimUnit): void;
  /** Spirit Walker: toggle between ethereal and corporeal form (morph + ethereal state). */
  toggleSpiritForm(unit: SimUnit): void;
  /** True during daylight (Dawn–Dusk on the sim clock). Shadow Meld is a night ability, and
   *  the day/night cycle is the only world state any spell currently reads. */
  isDay(): boolean;
  /** Does this unit's Shadow Meld work by DAY as well — a 1.31.0 Cloak of Shadows, on its own
   *  sheet or in its pack (SimWorld.meldsByDay) — or is the meld only the stance of a unit that
   *  is invisible for good anyway (Akama's Hide, SimWorld.permanentlyInvisible)? */
  meldsByDay(unit: SimUnit): boolean;
  /** Root/Unroot (`Aroo`): toggle an Ancient between planted and walking. False if it refused
   *  — the only refusal is trying to plant where the footprint no longer fits. */
  toggleRoot(unit: SimUnit): boolean;
  /** Entangle (`Aent`): wrap the nearest un-entangled gold mine within the ability's range.
   *  False when there is no mine in reach. */
  entangleMine(unit: SimUnit, def: AbilityDef): boolean;
  /** Eat Tree (`Aeat`): fell the nearest tree to (x, y) that `eater` can reach, and say
   *  whether there was one. The tree is destroyed outright — no lumber for anybody. */
  eatTree(eater: SimUnit, x: number, y: number, reach: number): boolean;
  /** Point a Moon Well at a unit to drink from it (`Ambt`). The pour itself is a tick, not
   *  an instant — see SimWorld.tickReplenish. */
  setReplenishTarget(well: SimUnit, targetId: number): void;
  /** Swap a unit between the two forms its ability names (DataA "Normal Form Unit" and
   *  UnitID1 "Alternate Form Unit") — Burrow and every other two-form ability. */
  morphToggle(unit: SimUnit, def: AbilityDef, rank?: number): boolean;
  /** Hex / Polymorph: make `target` a critter under `buff` (kind `hex`) — the critter its
   *  body calls for off `lvl`'s own Data columns, and the poof. See SimWorld.hexUnit. */
  hexUnit(target: SimUnit, lvl: AbilityLevel | undefined, buff: SimBuffInit): void;
  /** Look up another ability's own row. The town bell reaches for `Amil` this way so the
   *  militia's stats and timer stay stated once, on the ability that owns them. */
  abilityOf(id: string): AbilityDef | undefined;
  /** Call to Arms (`Amil`/`Amic`): send this unit to a hall to have its shape changed THERE.
   *  `hallId` 0 = the nearest hall of its own that carries the bell. False when there is
   *  none — a human with no Keep, Castle or starting Town Hall left cannot muster. */
  callToArms(unit: SimUnit, hallId?: number): boolean;
  /** Put a unit into the hold-position stance (order "hold"), clearing whatever it was
   *  doing. Shadow Meld melds a unit INTO this stance: WC3 has a melded unit "hold position
   *  and hold their fire", which is what stops it walking out of its own invisibility. */
  holdPosition(unit: SimUnit): void;
  /** Dismiss the caster's own summons of the given types — Feral Spirit replaces his old wolves on
   *  re-cast, and leaves another Far Seer's alone (tools/abilities-lab F 1436-1438). Each leaves via its OWN unsummon effect (the art it
   *  was summoned with), so this needs no art passed in. */
  dismissSummons(caster: SimUnit, typeIds: string[]): void;
  /** Play an effect model at a unit (targetId>0) or a point (renderer). `life` = how
   *  long (s) the model instance is held before detaching (default ~2s); pass a longer
   *  value for a sustained effect like Flame Strike's 7s fire pillar, or **0** for "exactly
   *  as long as the clip it opens on runs" — which is what art whose whole life is one
   *  Birth wants. `attach` is an `*attach` token list (`origin`, `overhead`): the model
   *  rides that BONE of `targetId`'s unit instead of being walked along under it. */
  emitEffect(art: string, x: number, y: number, targetId: number, life?: number, attach?: string[], opts?: EffectOpts): void;
  /** String a lightning bolt between two units (issue #97) — the ribbon art Chain Lightning,
   *  Healing Wave, the Drains, Mana Burn and Finger of Death use INSTEAD of an effect model.
   *  `id` is a LightningData row, normally taken straight off the ability
   *  (`def.lightning[0]` = the primary bolt, `[1]` = the secondary). `life` 0 = the row's own
   *  fade duration; `delay` staggers a chain's bounces. Ends attach at each unit's own
   *  missile launch/impact POINT, so a bolt leaves the caster's hands (or a Chimaera's jaws)
   *  and lands on the target's body rather than at their feet. `fromBody` is for a bolt that
   *  leaves a unit it STRUCK rather than one that threw it — a chain's bounce, a link between
   *  members, mana drawn OUT of a victim — which starts at that unit's impact point instead. */
  emitLightning(id: string, from: SimUnit, to: SimUnit, life?: number, delay?: number, tag?: string, fromBody?: boolean): void;
  /** Cut every live bolt carrying `tag` (see SimLightning.tag) — an interrupted channel
   *  taking its tether down with it. */
  stopLightning(tag: string): void;
  /** The persistent models a given BUFF row hangs on its holder. An ability that lists
   *  several buffs picks between them off its own numbers, and the role matters as much as
   *  the flavour: the Drain's nine are caster/target/icon × life/mana/both. */
  buffFxOf(buffId: string): BuffFx[];
  /** The model a given BUFF row throws its holder onto — Cyclone's funnel — or null for every
   *  buff that is simply worn (`BuffDef.carrier`). */
  buffCarrierOf(buffId: string): BuffFx | null;
  /** Of an ability's own `buffid1` list, the row for the domain a target is in — the AIR twin
   *  for a flyer, the GROUND twin for anything else (`AbilityRegistry.domainBuff`). Ensnare's
   *  `Bena,Beng` and Web's `Bwea,Bweb` are the whole family, and they wear different models. */
  domainBuff(ids: readonly string[], flying: boolean): string;
  /** How big a body is, as the SIZE QUALIFIER a target-art model names its clips with — ""
   *  (small), "Medium" or "Large". See BuffFx.anim and world.ts `bodySize`. */
  bodySize(u: SimUnit): string;
  /** Paint a temporary ground decal at a point — an `Splats\UberSplatData.slk` row id
   *  (Thunder Clap's `THND`). The row carries the texture, its half-width `Scale`, and
   *  the BirthTime/PauseTime/Decay fade the renderer plays it through. Which ability
   *  paints which splat is the engine's own wiring: nothing in AbilityData points at an
   *  ubersplat, but the table names the rows after the abilities that use them. */
  emitSplat(splatId: string, x: number, y: number): void;
  /** Register a repeating area effect (Blizzard waves, Rain of Fire, …). */
  addSpellField(f: SpellFieldInit): void;
  /** Start a Locust Swarm around `caster` (SimWorld.tickLocustSwarms). */
  startLocustSwarm(caster: SimUnit, def: AbilityDef, lvl: AbilityLevel): void;
  /** Drain up to `amount` mana from a unit; returns the mana actually removed
   *  (Mana Burn deals damage equal to what it burned). */
  burnMana(target: SimUnit, amount: number): number;
  /** Move a unit instantly to a point (Blink) — re-settles pathing. */
  teleport(unit: SimUnit, x: number, y: number): void;
  /** Begin a MASS TELEPORT (`AHmt`) onto `dest`: the caster's own nearby units are gathered
   *  and put down around it after the ability's own casting delay (`DataB` = 3 seconds). The
   *  world owns it rather than this handler because it is a CHANNEL — the same one a Scroll
   *  of Town Portal runs, minus the invulnerability — and everything that happens inside it
   *  (the lock on the caster, the swirl at both ends, the party being gathered from whoever
   *  is still alive when the clock runs out) outlives the tick that starts it. */
  massTeleport(caster: SimUnit, def: AbilityDef, dest: SimUnit): void;
  /** Change a unit's controller (Charm): new owner + team. */
  changeOwner(unit: SimUnit, owner: number, team: number): void;
  /** Take every buff off a unit, the undispellable too, but what is its own for good (a wolf's
   *  Permanent Invisibility). */
  wipeStatus(t: SimUnit): void;
  /** SimWorld.unitMeets — may this unit use the ability, as far as research goes? */
  unitMeets(u: SimUnit, id: string): boolean;
  /** Start a Possession (`Aps2`, `Apos`) of `seconds`. If it is held that long with both bodies
   *  still standing, the caster leaves her own body as `def`'s missile and the target changes
   *  hands where it lands (SimWorld.possessions). The buffs the two of them wear meanwhile are
   *  the handler's; this is the clock, and it lives on the world because either end can die
   *  inside it. */
  possess(casterId: number, targetId: number, seconds: number, def: AbilityDef): void;
  /** Dark Conversion (`ANdc`): after `seconds` asleep, IF the body is still standing it becomes
   *  a `typeId` of `owner`'s, wearing `art` as it turns. The clock is the world's for the same
   *  reason a Possession's is — the sleeper can be killed inside it. */
  convert(casterId: number, targetId: number, typeId: string, seconds: number, art: string): void;
  /** Take a unit off the map without a death — no corpse, no kill, no bounty (Soul
   *  Preservation's "into the nether-realm"). */
  removeFromGame(unit: SimUnit): void;
  /** Turn a unit into another type IN PLACE, keeping its id, owner, selection and health
   *  fraction (SimWorld.morphUnit) — Sacrifice's Acolyte becoming a Shade. */
  transformUnit(unit: SimUnit, typeId: string): void;
  /** Sacrifice: `offering` leaves the world into `pit`, whose queue then trains `into`
   *  (SimWorld.sacrificeInto). */
  sacrificeInto(pit: SimUnit, offering: SimUnit, into: string, rite: string): void;
  /** Taunt (`Atau`): the first pulse now, and `DataD` pulses `DataE` apart (SimWorld.tickTaunts). */
  taunt(caster: SimUnit, def: AbilityDef, rank: number): void;
  /** Take ONE buff instance off a unit and re-derive its stats — what Spell Steal lifts. */
  takeBuff(unit: SimUnit, buff: SimBuff): void;
  /** Mana Flare (`Amfl`): light the flare, or put it out (SimWorld.manaFlare). */
  manaFlare(caster: SimUnit, def: AbilityDef, rank: number): void;
  /** War Club (`Agra`): tear up the nearest tree to (x, y) the Giant can reach and swing it
   *  (SimWorld.grabTree). False when there is no tree in reach. */
  grabTree(caster: SimUnit, def: AbilityDef, rank: number, x: number, y: number): boolean;
  /** The nearest STANDING tree to (x, y) within `reach` of `from` — Sentinel's perch, which is
   *  not felled. Null when there is none. */
  treeNear(from: SimUnit, x: number, y: number, reach: number): { x: number; y: number } | null;
  /** Mount (`Acoi`): the nearest partner of the row's type comes to the caster and the two
   *  become the row's `UnitID1` (SimWorld.couple). False when nobody is in `Area1`. */
  couple(caster: SimUnit, def: AbilityDef, rank: number, partnerId?: number): boolean;
  /** Load Pilot (`Atlp`): `pilot` climbs into `host`'s one-seat hold (SimWorld.issueGarrison). */
  boardPilot(host: SimUnit, pilot: SimUnit): boolean;
  /** Drop Pilot (`Atdp`): everybody in `host`'s hold is put down beside it, now. */
  dropPilots(host: SimUnit): void;
  /** Take a price off a player's bank — false, and nothing taken, when it cannot pay. */
  chargePlayer(owner: number, gold: number, lumber: number): boolean;
  /** Neutral Spies (`Ansp`): every structure of a player hostile to `owner` is lit for `seconds`
   *  for `owner`'s side, invisible ones detected when `detect`. Answers how many were shown. */
  revealEnemyStructures(owner: number, team: number, seconds: number, detect: boolean): number;
  /** Dismount (`Adec`): the rider splits back into the row's DataA and DataB. */
  decouple(caster: SimUnit, def: AbilityDef, rank: number): void;
  /** Take a friendly STRUCTURE off the map and pay its salvage back (`Auns` Unsummon).
   *  `ratio` is DataA "Salvage Cost Ratio" and `step` DataB "Accumulation Step". Returns
   *  false when the target is not something this player may unsummon. */
  unsummonBuilding(caster: SimUnit, target: SimUnit, ratio: number, step: number): boolean;
  /** Kill a unit outright (Death Pact / Dark Ritual sacrifice, Transmute). */
  killUnit(unit: SimUnit): void;
  /** The caster blows ITSELF up: a death like any other, drawn with the model's "Death Spell" clip. */
  blowUp(caster: SimUnit): void;
  /** Avatar's body (`AHav`): wear the ALTERNATE half of the model for as long as the
   *  `avatar` buff holds (SimUnit.avatarForm). */
  wearAvatar(unit: SimUnit): void;
  /** Transmute (`ANtm`): melt a unit down for its owner-facing cost and pay the CASTER's
   *  player, then kill it. The factors are the ability's own columns; everything else (what
   *  the victim is worth, whose purse it lands in, the number that floats over the body) is
   *  the world's. Returns the gold paid. */
  transmute(target: SimUnit, caster: SimUnit, goldFactor: number, lumberFactor: number): number;
  /** Fell up to `max` trees within `radius` of a point and say WHERE each stood. Force of
   *  Nature is the reason it returns the spots rather than a count: its `targs1` is `tree`
   *  and each treant it makes stands in the hole its own tree left. */
  fellTrees(x: number, y: number, radius: number, max: number): Array<{ x: number; y: number }>;
  /** Immolation (`AEim`): light the caster, or put him out. The burn itself runs on the
   *  caster's own tick (world.ts tickImmolation) because it has to follow him around. */
  toggleImmolation(unit: SimUnit): void;
  /** Doom (`ANdo`): mark a unit so that DYING under the curse summons the Doom Guard its
   *  `UnitID1` names. Same shape as Black Arrow's minion — the death is the trigger, so the
   *  fact has to be recorded on the victim rather than acted on here. */
  markDoom(target: SimUnit, caster: SimUnit, def: AbilityDef, rank: number): void;
  /** PARASITE — the same, for the minion that hatches if it dies infested (SimUnit.parasite). */
  markParasite(target: SimUnit, caster: SimUnit, def: AbilityDef, rank: number): void;
  /** Big Bad Voodoo (`AOvd`): open the ritual. A channel, so the world keeps handing the
   *  invulnerability out for as long as the Shadow Hunter stands there (tickVoodoo). */
  voodoo(caster: SimUnit, def: AbilityDef, rank: number): void;
  /** How many units of a given type this owner already has alive — Carrion Beetles' own
   *  `Ucb5 "Max Units Summoned"` cap, which is the only thing stopping a Crypt Lord
   *  turning a battlefield of corpses into an army. */
  countOwned(owner: number, typeId: string): number;
  /** Seconds the caster's researched upgrades add to what its Raise Dead raises — the `rrai`
   *  effect, Skeletal Mastery's "+<Rusl,base1> seconds" (SimWorld.sumUpgradeBonuses). */
  raiseDeadBonus(caster: SimUnit): number;

  /** Mirror Image: run the caster-vanishes -> missiles -> illusions sequence (AOmi).
   *  Staged over time in the world, so the handler only kicks it off. */
  mirrorImage(caster: SimUnit, def: AbilityDef, rank: number): void;
  /** Inferno — a staged ability like Mirror Image: the meteor is in the air for the row's own
   *  "Impact Delay" before anything under it is touched. See SimWorld.startInferno. */
  inferno(caster: SimUnit, def: AbilityDef, rank: number, x: number, y: number): void;

  /**
   * Light a patch of fog for a player, for a while — the ONE thing the scouting items do
   * and the only effect in the game that touches vision without putting a unit on the map.
   * A Crystal Ball's targeted circle, a Flare Gun's flare, Dust of Appearance around the
   * hero, a Potion of Omniscience's whole map: same primitive, four radii.
   *
   * `detect` is the other half of what several of them buy — the reveal also strips
   * INVISIBILITY inside it (`Bdet`, which is why Dust and the Crystal Ball both carry a
   * "Detection Type" column). Without it the circle merely un-fogs ground.
   *
   * `follow` pins the circle to a unit instead of to a point (the Wand of Shadowsight's
   * "vision of a target unit"); `untilBuffGone` ends it when that unit stops carrying the
   * buff group, which is how "until that unit is dispelled" is expressed.
   */
  revealArea(owner: number, team: number, o: RevealOptions): void;
  /** A fresh number for a Sentinel's owl: its reveal and its model are ended by it. */
  perchKey(): number;
  /** The TREES half of an area dispel. Dispel Magic, Disenchant, Devour Magic and the dispel
   *  items all name `tree` in `targs1` though none of them harms one, and the only magic a tree
   *  can hold is a Sentinel: its owl is sent off and the sight it held closes. A row without
   *  `tree` (`[Adch]`) leaves it alone. Founders of the North depends on it — the
   *  log over a chopped tree is a re-dressed owl, and a dummy's Devour Magic takes it down. */
  dispelTrees(def: AbilityDef, x: number, y: number, radius: number): void;

  /**
   * Put ONE illusion of `of` on the field beside it, owned by `owner` — the Wand of
   * Illusion's whole effect. Mirror Image's own sequence is `mirrorImage` above: it copies
   * the CASTER, vanishes him and throws missiles. This copies the TARGET and does none of
   * that (see docs/illusions.md § Adding Wand of Illusion).
   */
  createIllusion(of: SimUnit, owner: number, team: number, sourceId: number, o: IllusionOptions): void;
}

/** See SpellApi.revealArea. */
export interface RevealOptions {
  x: number;
  y: number;
  radius: number;
  seconds: number;
  detect?: boolean;
  follow?: number; // unit id the circle rides on (0 = a fixed point)
  untilBuffGone?: string; // buff GROUP whose loss ends the reveal early
  delay?: number; // seconds before it opens (a flare is in the air for `Fla2` first)
  perch?: number; // the key of the owl holding it open from a tree (SpellApi.dispelTrees)
}

/** What a summon is beyond a unit on a clock (SpellApi.requestSummon). */
export interface SummonExtras {
  /** On a clock, and no SUMMON to anything that asks (SummonRequest.notSummon). */
  notSummon?: boolean;
  split?: LavaSplit;
  /** How far in front of the caster it lands (SummonRequest.ahead). */
  ahead?: number;
  /** Seconds it is made but not on the field (SummonRequest.hiddenFor). */
  hiddenFor?: number;
  /** The hero whose body it is a piece of (SummonRequest.pieceOf). */
  pieceOf?: number;
}

/** See SpellApi.createIllusion. */
export interface IllusionOptions {
  durationSec: number;
  dealt: number; // "Damage Dealt (%)" — an illusion's blows are worth this much
  taken: number; // "Damage Received Multiplier" — and it takes this much
  unsummonArt: string;
}

export interface SimBuffInit {
  kind: BuffKind;
  group?: string;
  timeLeft: number;
  sourceId: number;
  value?: number;
  value2?: number;
  /** How far round its holder this lets the side that laid it see (SimBuff.sight). */
  sight?: number;
  art?: string;
  /** The buff's persistent models + attachment points (def.buffFx). Pass this via
   *  `...fx(def)` — see below — rather than setting `art` by hand. */
  fx?: BuffFx[];
  /** The `B….` row this buff IS (`Ablo` → `Bblo`). Carried so the info panel's Status
   *  row can name and describe it the way the game does — see `fx(def)`, which supplies
   *  it alongside the art, and AbilityRegistry.buff(). */
  buffId?: string;
  /** The RANK this buff was laid at, of an ability that has more than one — see SimBuff.level
   *  and `buffLevel`. A handler need not say: `applyBuff` fills it in from the cast. */
  level?: number;
  /** The ability row and rank that laid it. See SimBuff.spell: `applyBuff` fills it in. */
  spell?: string;
  spellRank?: number;
  /** How much larger the holder is drawn. See SimBuff.grow. */
  grow?: number;
  delay?: number; // seconds before the effect engages (Wind Walk's Transition Time)
  /** Marks a Shadow Meld invisibility, which also breaks on MOVEMENT and at DAWN
   *  (world.ts tickMeld). See SimBuff.meld. */
  meld?: boolean;
  /** A `dot` that cannot land the killing blow — WC3 poison. See SimBuff.nonLethal. */
  nonLethal?: boolean;
  /** Seconds between a `dot`'s bites (1 when absent) and before the first (at once when absent). */
  beat?: number;
  beatIn?: number;
  /** Runs on the holder's HEALTH BAR rather than on a clock: it ends the moment the unit is
   *  at full hit points, whenever that is. See SimBuff.untilHealed (Staff of Sanctuary). */
  untilHealed?: boolean;
  /** Dispel Magic may not remove this (Doom). See SimBuff.undispellable. */
  undispellable?: boolean;
  /** A slow whose speed comes back in this many steps over its life, and the seconds it holds the
   *  target still first. See SimBuff.regain and SimBuff.hold. */
  regain?: number;
  regainAttack?: number;
  regainPower?: number;
  hold?: number;
  /** Laid by an AURA's refresh rather than cast. See SimBuff.aura. */
  aura?: boolean;
  /** The ability (and rank) whose row a PROC of this buff reads. See SimBuff.procAbility. */
  procAbility?: string;
  procRank?: number;
  /** A SLOW's Stacking Types bits (STACK_MOVEMENT / STACK_ATTACKRATE). See SimBuff.stacks. */
  stacks?: number;
}

/** The art half of an applyBuff: spread into a SimBuffInit (`...fx(def)`).
 *
 *  A buff's persistent model lives on its BUFF row, not on the ability — most
 *  buff-applying abilities (Divine Shield, Slow, Bloodlust, Inner Fire…) have no
 *  TargetArt of their own at all, so reaching for `def.targetArt` here silently
 *  rendered nothing. `def.targetArt` is the one-shot CAST burst (Holy Light's
 *  flash) and belongs in emitEffect, not on a buff. Falls back to targetArt for
 *  the handful of custom abilities that do put their buff model there.
 *
 *  It also carries the buff's own ID along, because the same row is what the info
 *  panel's Status row reads its icon, name and tooltip off (see BuffDef). */
export function fx(def: AbilityDef): { art: string; fx: BuffFx[]; buffId: string } {
  const buffId = buffIdOf(def);
  if (def.buffFx.length) return { art: def.buffArt, fx: def.buffFx, buffId };
  return { art: def.targetArt, fx: def.targetArt ? [{ path: def.targetArt, attach: [] }] : [], buffId };
}

/** The buff row `id` as a worn buff, for an ability that lists more than one in its `BuffID1`. */
function wornAs(api: Pick<SpellApi, "buffFxOf">, id: string): { art: string; fx: BuffFx[]; buffId: string } {
  const list = api.buffFxOf(id);
  return { art: list[0]?.path ?? "", fx: list, buffId: id };
}

/** The `n`th buff of the ability's own list, or its first when a map's row names fewer. */
const buffAt = (def: AbilityDef, n: number, rank = 1): string =>
  def.levelData[Math.min(Math.max(1, rank), def.levelData.length) - 1]?.buffs?.[n] ?? buffIdOf(def, rank);

/** A buff that does nothing but be there: the row's own art while it lasts, and an answer to a map's
 *  script that asks. Undispellable, or a caster would spend its mana on a clock this short. */
export function markBuff(buffId: string, seconds: number, sourceId: number, fx: BuffFx[]): SimBuffInit {
  return { kind: "mark", group: `mark:${buffId}`, timeLeft: seconds, sourceId, buffId, art: fx[0]?.path ?? "", fx, undispellable: true };
}
function mark(api: Pick<SpellApi, "applyBuff" | "buffFxOf">, t: SimUnit, buffId: string, seconds: number, sourceId: number): void {
  if (buffId) api.applyBuff(t, markBuff(buffId, seconds, sourceId, api.buffFxOf(buffId)));
}

/** What every ordinary stun wears, whatever laid it: `[BPSE]` "Stunned (Pause)". Firebolt names no
 *  buff at all, and Cluster Rockets, the Volcano, Inferno and the Stasis Trap wear this and not
 *  their own (the 1.30.4 client, tools/abilities-lab). */
export const STUN_BUFF = "BPSE";

/** …and what every Berserk wears where its row names none: `[Bbsk]` "Berserk". */
const BERSERK_BUFF = "Bbsk";

/**
 * The buff art for Ensnare and Web: the right one of the ability's AIR/GROUND buff rows, with
 * the size of clips the caught body wants (see BuffFx.anim).
 *
 * Returns the same `{ art, fx, buffId }` shape `fx()` does, so the caller spreads it exactly the
 * same way.
 */
function netFx(
  api: Pick<SpellApi, "domainBuff" | "buffFxOf" | "bodySize">,
  def: AbilityDef,
  lvl: AbilityLevel,
  t: SimUnit,
): { art: string; fx: BuffFx[]; buffId: string } {
  const buffId = api.domainBuff(lvl.buffs.length ? lvl.buffs : [buffIdOf(def)], t.flying);
  const anim = api.bodySize(t);
  const list = api.buffFxOf(buffId).map((f) => ({ ...f, anim }));
  return { art: list[0]?.path ?? def.targetArt, fx: list, buffId };
}

/**
 * Aerial Shackles' art on its TARGET. `[Amls] BuffID1 = Bmlc,Bmlt` lists the caster's buff
 * first and the victim's second, and only the second carries a model:
 *
 *     [Bmlt]  Targetart = Abilities\Spells\Human\AerialShackles\AerialShacklesTarget.mdl
 *             Targetattach = chest,mount
 *
 * so `fx(def)` — buffid1's art, i.e. Bmlc's, which is none — drew nothing on the bound flyer.
 * The model ships the ensnare family's three SIZED sets ("Birth"/"Stand"/"Death", "… Medium",
 * "… Large", parsed out of the install), so the body's size rides on the buff exactly as a
 * net's does (BuffFx.anim): Birth as the shackles close, Stand for as long as the buff is
 * worn — the channel, which tickDrains strips the moment it breaks — and Death as they open.
 * A map row with one buff falls back to that one.
 */
function shackleFx(
  api: Pick<SpellApi, "buffFxOf" | "bodySize">,
  def: AbilityDef,
  lvl: AbilityLevel,
  t: SimUnit,
): { art: string; fx: BuffFx[]; buffId: string } {
  const ids = lvl.buffs?.length ? lvl.buffs : [buffIdOf(def)];
  const buffId = ids[ids.length - 1];
  const anim = api.bodySize(t);
  const list = api.buffFxOf(buffId).map((f) => ({ ...f, anim }));
  if (!list.length) return { ...fx(def), buffId };
  return { art: list[0].path, fx: list, buffId };
}

/**
 * The "Level:" a buff of this ability prints on the info panel, or undefined for none.
 *
 * Read off the 1.30.4 client (2026-12-14): the Status tooltip carries the line for every buff
 * whose ability has MORE THAN ONE rank (Devotion Aura, Brilliance Aura, Frost Armor) and leaves
 * it out for a single-rank one (War Drums, Bloodlust, Slow, Unholy Frenzy).
 */
export function buffLevel(def: AbilityDef, rank: number): number | undefined {
  return def.levelData.length > 1 ? rank : undefined;
}

/** An ability's buff row (`buffid<rank>`, first of the list). Rank is rarely worth passing:
 *  no stock ability changes which buff it applies between ranks — the LEVELS of a spell
 *  differ in numbers, not in the state they put the target in. */
export function buffIdOf(def: AbilityDef, rank = 1): string {
  const lvl = def.levelData[Math.min(Math.max(1, rank), def.levelData.length) - 1];
  return lvl?.buffs?.[0] ?? ""; // `buffs` is absent on hand-built defs (tests, custom rows)
}

export interface SpellFieldInit {
  code: string;
  x: number;
  y: number;
  area: number;
  damagePerWave: number;
  waves: number;
  interval: number; // seconds between waves
  casterId: number;
  art: string;
  /** The looping bed under this field for as long as it runs — an AbilitySounds.slk LABEL
   *  (see AbilityDef.fxLoopSound / effectSoundLooped), carried on the field so the renderer
   *  can key one loop per field without having to find the ability again. */
  loopSound?: string;
  artGap?: number; // seconds between one wave's copies of `art` appearing (default 0: all at once). See SHARD_GAP.
  artPerWave?: number; // how many copies of `art` to scatter across the area each wave (default 1).
  //                      WC3's Blizzard rains a handful of shards per wave, not a single one.
  waveSound?: boolean; // cue the art's folder WAV once per wave (Blizzard's shard fall).
  delay?: number; // seconds before the FIRST wave (default 0 = fire immediately). Lets a
  //                 field start after another (Flame Strike's subsiding burn follows the pillar).
  maxDamagePerWave?: number; // "Maximum Damage per Wave" (DataF): the total a single wave may
  //                            deal across everything it hits. Over that, the wave splits its
  //                            budget evenly — Blizzard's 30/wave hits 5 units for full, 10 for 15.
  buildingReduction?: number; // "Building Reduction": the SHARE of the wave's damage a BUILDING
  //                             takes (0.5 → half, Starfall's 0.35 → 35%). 0/absent = full.
  /** The buff a unit wears for having been under a wave, until the next one is due (`landWave`):
   *  Blizzard's `BHbz`, Death and Decay's `BUdd`. It does nothing; a map's script asks for it. */
  mark?: string;
  /** A slow re-laid by each wave on every unit in it, for one interval: Earthquake's. */
  slow?: { group: string; value: number; art: string; fx: BuffFx[]; buffId: string };
  /** A storm that strikes each body in the circle on a clock of its own instead of all of them in
   *  waves (Monsoon): every `interval` give or take `spread` of it, plus up to `lag` seconds, for
   *  `lasts` seconds. `due` is the live clocks, [unit id, seconds left]. */
  bolts?: { lasts: number; spread: number; lag: number; due: Array<[number, number]> };
  /** Its damage meets the target's ARMOUR as well as its armour class: a Volcano's rocks. */
  armoured?: boolean;
  dot?: { dps: number; duration: number; heroDuration: number; group: string; art: string; buffId: string; level?: number }; // per-wave
  //       burn left on everything the wave hits (Rain of Fire's "and N damage per second for 3 seconds").
  /** A STUN laid on every non-building a wave hurts — Volcano's "causing N damage to each
   *  target and stunning it for `Dur1` seconds" (2, `HeroDur1` 1 on a hero or a resistant
   *  body, the `dur` rule). Re-laid by each wave, like `dot`. */
  stun?: {
    duration: number; heroDuration: number; art: string; fx: BuffFx[]; buffId: string; level?: number;
    /** Laid ONCE on a body, by the first wave that hurts it, rather than re-laid by each: Cluster
     *  Rockets' "stunning them for <ANcs,Dur1> second" over ground that burns for as long again.
     *  The ids it has been laid on. */
    hit?: number[];
  };
  /** Two rings instead of one: the full `damagePerWave` inside `fullRadius` of the impact's
   *  centre and `factor` × it from there out to `area` (measured to the body's edge, as the
   *  area scan measures). Volcano's `Nvc6 "Half Damage Factor"`, per rock. The stun, the building
   *  factor and everything else a wave does are the same in both rings. */
  halfRing?: { fullRadius: number; factor: number };
  impactDelay?: number; // seconds between a wave's art SPAWNING and its damage landing. The shard
  //                       is a falling model, and WC3 hurts you when it hits the ground, not when
  //                       it appears in the sky. See SHARD_FALL.
  /** Each wave is a BEAST set running rather than something landing on the spot (Stampede): `area`,
   *  `damagePerWave` and `impactDelay` are its explosion's, and it explodes on the first body its
   *  side may strike that it passes within `collision` of — or on nothing, and fades out at the end
   *  of its run. The herd crosses (x, y) along `dir`, from `reach` behind it to `reach` ahead, on
   *  lines as far as `reach` to either side. See SimWorld.looseBeast. */
  herd?: { art: string; deathArt: string; speed: number; reach: number; collision: number; dirX: number; dirY: number };
  /** Damage is a FRACTION OF EACH TARGET'S MAXIMUM LIFE, not a flat number. Death and Decay
   *  is the whole reason: `Udd1` is named "Max Life Drained per Second (%)" and reads 0.04,
   *  which is why it melts a Town Hall and tickles a Ghoul. */
  damagePctOfMax?: boolean;
  /** Fell trees in the area even though `targs1` doesn't list `tree`. Death and Decay clears
   *  a forest in the real game, but its Targets Allowed is only `air,ground,structure,ward` —
   *  the flag list can't express it, so the ability states it (cf. POLARITY_SPELLS). */
  fellsTrees?: boolean;
  /** Only STRUCTURES take this field's damage. Earthquake's `Oeq2` is named "Damage per
   *  Second to Buildings" and its units half is a slow, not a wound — the tooltip says so
   *  outright ("damages buildings … slows units"). */
  buildingsOnly?: boolean;
  /** Each wave lands wherever the CASTER now stands, and the field ends with him. Bladestorm:
   *  the storm is "around the Blademaster", who keeps walking and fighting inside it. */
  followCaster?: boolean;
  /** Ethereal units are spared: the field's damage type is physical. Bladestorm (Enhanced —
   *  the classic.battle.net Blademaster page: "Does not damage Ethereal units") and Volcano
   *  (Normal), per FIELD_PIERCES_SPELL_IMMUNITY's source. */
  skipEthereal?: boolean;
  /** The field rocks the CAMERA while it runs (Earthquake, the one thing in the game that
   *  does). Presentation only — see MapViewerScene.updateFieldLoops. */
  shake?: boolean;
  /** A model held on the CASTER's spot for exactly as long as the field runs — Birth as it
   *  opens, its Stand looped, Death the frame the field ends (its waves spent, or the channel
   *  broken). Starfall's `[XEsf] Effectart = StarfallCaster.mdl` is this: a three-act model
   *  (Birth 0–2667, Stand 3567–4567, Death 5200–5467) standing where the Priestess stands, not
   *  a shard to scatter. Drawn off `activeSpellFields` (mapViewer collectFieldCasterFx). */
  casterArt?: string;
  /** …and the same three acts at the field's CENTRE: one model sized for the whole circle,
   *  Birth as the field opens, its Stand LOOPED for as long as the field is listed, and its
   *  Death the frame it ends — waves spent or channel broken. Earthquake's `[XOeq] Effectart =
   *  EarthQuakeTarget.mdl` is this (Birth 167–1200, Stand 1233–10274, Death 62300–63267): a
   *  one-shot held for a flat 25 s played its Birth, froze on its last frame and blinked out,
   *  and never died with the Far Seer's channel. Drawn off `activeSpellFields` (mapViewer
   *  collectFieldCenterFx). */
  centerArt?: string;
  /** A model played ON every unit a wave hurts, riding it (`hitAttach`, the buff row's
   *  `Targetattach`) for its own clip — Starfall's `[AEsd] Targetart = StarfallTarget.mdl`,
   *  one star per unit per wave. */
  hitArt?: string;
  hitAttach?: string[];
  /** A HEALING field: every wave restores this much life to each unit standing in the circle
   *  that the ability's own row admits (allegiance and kinds, the test `alliesInArea` asks)
   *  and that is not mechanical — scaled by `buildingReduction` on a structure like damage.
   *  Healed WAVE BY WAVE rather than handed out as a heal-over-time at the press, so it obeys
   *  a field's rules: a unit that walks in is healed, one that walks out stops being healed,
   *  and a broken channel stops the healing with the field (Tranquility). */
  healPerWave?: number;
  /** The buff a healed unit WEARS for as long as the waves keep reaching it — re-applied each
   *  wave for a little over one interval, so its model holds its Stand while the unit stays in
   *  and plays its Death once the waves stop coming (Tranquility's `[AEtr]` TranquilityTarget). */
  healBuff?: { group: string; art: string; fx: BuffFx[]; buffId: string; level?: number };
  /** A model played on every unit a HEALING wave reaches, once per wave — Healing Spray's
   *  `[XNhs] Specialart = HealTarget.mdl`, the flash of the bottle breaking over it. */
  healArt?: string;
  /**
   * A field that HOLDS a state on what stands in it rather than hurting it: every wave lays this
   * buff on each unit the ability's own row admits, HOSTILE to the caster, for a little over one
   * interval — so it is worn for exactly as long as the field runs and comes off a beat after
   * the field ends, however it ends (Cloud, `Aclf`). No damage, no impact, nothing provoked.
   * One buff, one model, as many `states` as its row states (`silenceStates`). A row whose
   * Targets Allowed names our own side by word (`friend`, `self`) holds that side as well.
   */
  holdBuff?: { states: SilenceState[]; group: string; art: string; fx: BuffFx[]; buffId: string; level?: number };
  /** Each wave SUMMONS instead of striking. `cast`: the wave is another ability's effect, cast by
   *  the field's caster at a random spot in the circle (Rain of Chaos's DataA, an Inferno each
   *  wave). `units`: the wave is `min`..`max` of `types`, each type rolled per body, stepping out
   *  at the field's centre as summons with no clock (Dark Portal). See SimWorld.summonWave. */
  summonWave?: { cast: { abilityId: string; rank: number } } | { units: { types: string[]; min: number; max: number } };
  /** A channelled code fired with NO channel to break — a powerup walked over, a trigger's own.
   *  The channel test (CHANNELED) would end its field the tick it began, so it runs its course
   *  instead. (A PRESSED item holds its channel — SimWorld.holdItemChannel.) */
  unchanneled?: boolean;
  /** The row's Targets Allowed, when the caster does not carry the ability itself — an item
   *  does not put its ability on the hero's list, which is where the field otherwise reads it. */
  targetFlags?: string[];
  /** "Max Damage" read as a HEALING budget: the most one wave may restore across everybody it
   *  reaches, split evenly past that — the same rule `maxDamagePerWave` is for a hurting wave. */
  maxHealPerWave?: number;
  /**
   * The wave is THROWN by the caster rather than falling out of the sky: each of its
   * `artPerWave` copies of `art` is a real missile flown from the caster to its spot in the
   * circle, at the row's own `Missilespeed` and lobbed by its own `Missilearc` (sim/missile.ts),
   * and the wave's damage or healing lands when the missiles do — its distance over the speed
   * after the throw. Healing Spray's bottles and Cluster Rockets' rockets: both rows name a
   * `Missileart` and no art field that falls, and both Ubertips describe a THROW ("Sprays …",
   * "Fires a salvo of rockets"). The caster's own spot at the throw is `ox`/`oy`, kept for a
   * wave thrown after he has died or wandered — it still leaves from where he stood.
   */
  thrown?: { speed: number; arc: number };
  /** The wave is thrown OUT OF THE CENTRE instead, rock by rock — a Volcano's (see VOLCANO, which
   *  is where every number of it that the row does not state is measured). Each rock is its own
   *  impact: `damagePerWave` within `full` of where it lands and `halfRing.factor` of it out to
   *  `half`, and a body is hurt ONCE a wave however many come down round it. `delay` is the time
   *  to the first wave, and the field stands `waves` × `interval` in all. */
  rocks?: { art: string; speed: number; arc: number; rings: number; perRing: number; gap: number; full: number; half: number; height: number; rise: number };
  /** `centerArt` by DESTRUCTIBLE type instead of by path: the row's own model (with the map's w3b
   *  edits, which the renderer's tables have and the sim's have not) — Volcano's `UnitID1 = Volc`. */
  centerDestructible?: string;
  /** An UberSplatData row cracked into the ground at the centre for as long as the field stands:
   *  in over its BirthTime, out over its Decay once the field goes. */
  centerSplat?: string;
  /** A model played once at the centre as the field ends — `[XNvc] Specialart =
   *  VolcanoDeath.mdl`, the dust and lava over the cone as it sinks. */
  endArt?: string;
}

/** The model a FIELD paints on the ground, and the looping bed it lays under it.
 *
 *  Neither is normally on the ability row: WC3 puts them on the ability's EFFECT OBJECT,
 *  the `[X….]` section its `EfctID1` column names (see AbilityDef.fxArt) — `[AUdd] EfctID1
 *  = XUdd`, and `[XUdd]` is where `DeathandDecayTarget.mdl` and `Effectsoundlooped =
 *  DeathAndDecayLoop` sit. Nine of our field spells are like that (Blizzard, Rain of Fire,
 *  Starfall, Volcano, Flame Strike, Earthquake, Tranquility, Death and Decay, Healing Spray
 *  and Cluster Rockets), which is why they used to run with bare ground and no sound.
 *  `areaArt` and
 *  `targetArt` come first for the custom rows that DO put the model on the ability itself.
 *  A row that names none anywhere DRAWS none: there used to be a table of "the model this
 *  code is known to use" behind these, and it put Blizzard's shards over every map spell that
 *  is built on Blizzard for its targeting circle and has had its effect row taken off on
 *  purpose (DotA's Decay, `[A15S] code = AHbz` with no `EfctID`). */
function fieldArt(def: AbilityDef): string {
  return def.areaArt || def.fxArt || def.targetArt || "";
}
/** …and the loop label: the effect object's, else the ability's own (Stampede and Locust
 *  Swarm carry `Effectsoundlooped` on themselves and have no effect object at all). */
function fieldLoop(def: AbilityDef): string {
  return def.fxLoopSound || def.effectSoundLooped;
}

/** One state a Silence-family buff puts its wearer in (`silenceStates`). */
export interface SilenceState { kind: BuffKind; value: number; value2?: number }

/**
 * THE SILENCE FAMILY's four columns, as the states they put a unit in. Silence (`ANsi`),
 * Drunken Haze (`ANdh`) and Cloud (`Aclf`) are one row shape — AbilityMetaData `Nsi1..Nsi4`,
 * `useSpecific = ANsi,ACsi,ANdh,Aclf,AIse,AIfg` — and a map turns one into another by moving
 * the numbers, so all of them are read whichever ability it is:
 *   DataA "Attacks Prevented"        a `silenceFlags` BIT field (UI\UnitEditorData.txt: 1 melee,
 *                                    2 ranged, 4 special, 8 spells)
 *   DataB "Chance To Miss (%)"
 *   DataC "Movement Speed Modifier"  DataD "Attack Speed Modifier"
 *
 * The two modifiers have no one sign. The stock rows settle only Drunken Haze's, where
 * 0.15 is "movement speed … reduced by 15%"; every stock Cloud and Silence has 0. Maps settle
 * Cloud's, the other way round: Test of Balance's Smoke Bomb (`A0NW code=Aclf`) is −0.4 under
 * "slows enemies by 40%", and DotA's Smoke Screen (`A0E7`) is −0.25. So `slows` is the sign
 * that slows on the row being read. Silence's is taken to be Cloud's; nothing seen states it.
 */
export function silenceStates(lvl: AbilityLevel, slows: 1 | -1): SilenceState[] {
  const out: SilenceState[] = [];
  const move = d(lvl, 2) * slows;
  const attack = d(lvl, 3) * slows;
  if (move > 0 || attack > 0) out.push({ kind: "slow", value: Math.max(0, move), value2: Math.max(0, attack) });
  if (move < 0 || attack < 0) out.push({ kind: "haste", value: Math.max(0, -move), value2: Math.max(0, -attack) });
  const miss = d(lvl, 1);
  if (miss > 0) out.push({ kind: "miss", value: miss });
  const mask = d(lvl, 0);
  if (mask === 8) out.push({ kind: "silence", value: 0 });
  else if (mask) out.push({ kind: "prevent", value: mask });
  return out.length ? out : [{ kind: "mark", value: 0 }]; // a row that states nothing is still worn
}

/** Lay those states on one unit as ONE buff: the first carries its model and icon. */
function applySilenceStates(api: SpellApi, t: SimUnit, def: AbilityDef, states: SilenceState[], group: string, timeLeft: number, sourceId: number): void {
  states.forEach((st, i) => api.applyBuff(t, { ...st, group, timeLeft, sourceId, ...(i ? {} : fx(def)) }));
}

/** How a wave sweeps and how it shows itself (SpellApi.launchWave). */
export interface WaveOptions {
  tx: number; // aim point — the wave takes its DIRECTION from this, not its length
  ty: number;
  dist: number; // how far the front runs
  halfWidth: number; // how far round its front it catches, at the start of the run
  endWidth?: number; // …and at the end of it, for a row with a "Final Area" (waveWidth); else the same
  budget?: number; // total damage the wave may spend (the family's "Maximum Damage")
  speed?: number; // world units a second; defaults to the row's `Missilespeed`
  /** One-shot effects dropped along the line every `step` units, for a wave whose art is
   *  the ground it passes over rather than a projectile (Impale's tendrils). */
  trail?: { art: string; step: number };
}

/** Animate Dead's half of a raise (see SpellApi.raiseClaimed). */
export interface RaiseOptions {
  durationSec: number; // 0 = permanent (Resurrection)
  invulnerable?: boolean; // `Hre2 "Raised Units Are Invulnerable"`
  art?: string; // the burst each body rises in
  unsummonArt?: string; // …and the one that replaces it when the timer runs out
  markBuff?: string; // the buff each body wears while it stands (`BUan`)
  notSummon?: boolean; // timed, and yet no SUMMONED unit: nothing dispels it
  raisedBy?: string; // the raising ability's id (SimUnit.raisedBy) — a timed raise's bar label and tint
  /** The unit that raised them — `GetSummoningUnit` for a TIMED raise (a skeleton is a summon;
   *  a Resurrection is not, and gets no summon event). Filled in by `raiseCorpses`. */
  summoner?: number;
}

/** Where a cast is aimed. */
export interface CastContext {
  targetId: number; // unit target (0 = none)
  x: number; // point target / caster position
  y: number;
  /** Set when this call is a WAVE reaching a unit rather than the cast itself (see
   *  SpellApi.launchWave): `targetId` is the unit the front just swept over, and `budget`
   *  is the wave's remaining total-damage allowance, which the handler spends. */
  wave?: { budget: number };
  /** Set when a NEUTRAL building's ability is used by a player who does not own it — the
   *  Goblin Laboratory's Reveal (`Andt`), pressed by whoever has a unit at its door
   *  (SimWorld.neutralCast). The building is still the caster; what it does is done FOR this
   *  player and their side, and paid for by them. */
  onBehalfOf?: { owner: number; team: number };
  /** An ORB let this off with a blow (`AIsb`): spell immunity does not stop it. */
  orb?: boolean;
  /** An AUTOCAST fired this, not an order — Spell Steal leaves some buffs to a manual cast. */
  auto?: boolean;
}

type Handler = (api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number, ctx: CastContext) => void;

/**
 * Impale's slam. `[AUim]` names ONE art — `Specialart = ImpaleMissTarget.mdl`, the tendril
 * that bursts out of empty ground — and its buff `[BUim]` names the tendril that CATCHES a
 * unit (`Effectart = ImpaleHitTarget.mdl`, `Effectattach = sprite,first`: a carrier, see
 * `buffCarrierOf`). The Crypt Lord's own slam is in the same folder and no row names it:
 *
 *     Abilities\Spells\Undead\Impale\ImpaleCaster.mdx
 *
 * art the engine knows and the table does not.
 */
const IMPALE_CASTER_ART = "Abilities\\Spells\\Undead\\Impale\\ImpaleCaster.mdx";

/**
 * The marker a REVEAL plants at the centre of the ground it lights — the Crystal Ball, Far
 * Sight, and the Reveal of an Arcane Tower or a Goblin Laboratory: `AItbTarget.mdx`, the Dust
 * of Appearance's own puff (`[AItb] Casterart`), its one Stand clip LOOPED for as long as the
 * reveal holds. This is the developer's reading of the original client, and it is taken over
 * the one the tables suggest: all four rows name `EfctID1 = Xbdt`, whose `Effectart` is
 * `Andt\Andt.mdl` (CommonAbilityFunc [Xbdt]) — a model that is in the install (Birth + Stand)
 * but is not what the developer sees the original play there.
 * Seen by EVERY player (`global`), whose fog it ignores: being scouted is the news it carries.
 * And HEARD: the model carries its own `SNDxANDT` event (AnimLookups ANDT → AnimSounds
 * "RevealMap" → `Abilities\Spells\Other\Andt\RevealMap.wav`), played once as it lands
 * (`sound`) rather than on every lap of the Stand it is parked on.
 */
const REVEAL_TARGET_ART = "Abilities\\Spells\\Items\\AItb\\AItbTarget.mdx";

/** One reveal: light `radius` round (x, y) for `seconds`, for this player's side, uncovering
 *  the invisible units inside it for as long as it lasts (ItemReveal.detect), and plant its
 *  marker there for the same length (REVEAL_TARGET_ART). */
function revealPlace(api: SpellApi, owner: number, team: number, x: number, y: number, radius: number, seconds: number): void {
  api.revealArea(owner, team, { x, y, radius, seconds, detect: true });
  api.emitEffect(REVEAL_TARGET_ART, x, y, 0, seconds, undefined, { anim: "hold", global: true, sound: true });
}

/** `FlareTarget.mdl` — what `[Xfla] Effectart` names, for a row whose effect object is missing. */
const FLARE_TARGET_ART = "Abilities\\Spells\\Human\\Flare\\FlareTarget.mdx";
/** One pass of the Drain models' Stand, in seconds — `ManaDrainCaster.mdx` and
 *  `ManaDrainTarget.mdx` both carry `Stand [0, 1000]` (read off the install's models). How
 *  long an instant press holds them before their Death (the Wand of Mana Stealing, `Aste`). */
const MANA_DRAIN_STAND = 1;

/**
 * A FLARE — the Mortar Team's `Afla` ("Launches a Dwarven flare above a target point, which
 * reveals that area for <Afla,Dur1> seconds. |nReveals invisible units.", HumanAbilityStrings)
 * and the Flare Gun's `AIfa`, which carries the same row shape and the same art. It is not a
 * reveal marker: the gun fires `Casterart = FlareCaster.mdl` (its one Birth) at the shooter, and
 * `Fla2` "Effect Delay" (DataB, 0.8 on both) later the flare itself — `EfctID1 = Xfla` →
 * `FlareTarget.mdl`, one 4-second Birth of a flare coming down out of the sky — lands on the
 * target, and only then does the ground light. Its sound is four SND events parked in that
 * Birth (`SNDXAFL1..4` → FlareTarget1..4.wav, `events`). Area1 1800; Dur1 15 (Afla) / 45 (AIfa).
 *
 * `Fla1` "Detection Type" (DataA) is the `[detectionType]` enum of UI\UnitEditorData.txt —
 * 0 none, 1 invisible, 2 burrowed, 3 both — so the Flare Gun's 1 detects invisible units as
 * the Mortar Team's 3 does. Anything but 0 detects: burrowing is invisibility here.
 */
function flare(api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number, ctx: CastContext, fallbackSeconds: number): void {
  const lvl = lv(def, rank);
  const delay = d(lvl, 1, 0.8);
  const seconds = dur(lvl, caster) || fallbackSeconds;
  if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id, 0, def.casterAttach);
  api.revealArea(caster.owner, caster.team, { x: ctx.x, y: ctx.y, radius: lvl.area || 1800, seconds, detect: d(lvl, 0, 0) > 0, delay });
  api.emitEffect(def.fxArt || FLARE_TARGET_ART, ctx.x, ctx.y, 0, 0, undefined, { global: true, events: true, delay });
}
/** The group of the short stun a hurled unit spends in the AIR (spells.ts `AUim`). */
export const IMPALE_AIR_GROUP = "impaleAir";

/** When a shard's damage lands, measured off the models themselves: in BOTH
 *  BlizzardTarget.mdx and RainOfFireTarget.mdx (the same rig, reskinned) the falling
 *  helper `Dummy01` drops from z=+161 to the ground over 33→833ms, and the impact
 *  burst emitters (BlizParticle01x, Rain of Fire's Sphere1x debris) switch their
 *  visibility on at exactly 800ms. The rest of the 3.3s "Birth" clip is the ice/fire
 *  lingering on the ground. So a wave hurts you 0.8s after it appears in the sky —
 *  you can walk out from under a Blizzard you see coming. */
const SHARD_FALL = 0.8;
/** A wave's shards do not come down together: they are thrown one after another, this far apart.
 *  Measured off a 60 fps recording of the real client's Blizzard, six shards a wave: the impact
 *  flashes of three waves came at 8.77 / 8.82 / 8.87 / 8.90 / 8.95 / 9.00 s, and the waves before
 *  and after it the same to a frame. Rain of Fire's rocks fall in the same file. */
const SHARD_GAP = 0.05;

// Flame Strike models, straight from the real game data (War3x, Abilities\Spells\Human\
// FlameStrike\). The ability's Specialart lists FlameStrike1,FlameStrike2,FlameStrike
// but our data keeps only the first (FlameStrike1); WC3 erupts the PLAIN FlameStrike
// pillar, whose "birth" clip burns for ~7.2s — the lingering fire. FlameStrikeEmbers
// (a ~0.7s flame burst) is dropped in a ring to paint the burning circle at ignition.
const FLAMESTRIKE_PILLAR = "Abilities\\Spells\\Human\\FlameStrike\\FlameStrike.mdx";
const FLAMESTRIKE_EMBERS = "Abilities\\Spells\\Human\\FlameStrike\\FlameStrikeEmbers.mdx";

/**
 * What a Volcano's row does not say, MEASURED off the original client (a screen recording of
 * 1.30-era data, 2026-12-01: 8 waves of it over two gnolls that never moved and a Gnoll Brute).
 *
 *  · The first rock leaves 1.0 s after the ground starts to crack, a wave every `DataC` after, and
 *    the cone stands 40 s — 8 × 5 — whatever the Ubertip's "35" says (the 1.32 row's 5 × 3 is the
 *    15 its own Ubertip says).
 *  · A wave is one rock at the tip and then `DataA` rings of SIX rocks each, evenly out to the whole
 *    of `Area1`, at RANDOM angles, spat out over about two seconds — 19 rocks at the stock 3. The
 *    recording fits "3, 6, 9" as well; the developer chose six a ring (2026-12-16), because a map
 *    that raises the count (Test of Balance's 6) threw 64 rocks a wave on the other reading.
 *  · A unit is hurt at most once a wave: the one on the tip for the whole 100 at every wave it was
 *    there for, the gnolls — 290 out — for 50 in two waves of three. `half` is what makes six
 *    rocks on their ring reach them that often, and took the first wave's to 160 away; `full` is
 *    half of it. Neither radius is stated anywhere: retune them here if they are ever measured.
 *  · `[NVOL]` (UberSplatData, "Volcano", scale 384) cracks the ground under it, birth to end.
 *
 * The vent is the model's: Volcano.mdx's `Tube01` climbs to 223 over a 5 s Birth, and the rim then
 * stands 200 over the ground (the Stand clip's extent).
 */
const VOLCANO = { delay: 1, perRing: 6, gap: 0.1, full: 65, half: 130, height: 200, rise: 5, splat: "NVOL" };

/** Effect duration on a target: heroes resist longer effects (herodur). */
export function dur(lvl: AbilityLevel, target: SimUnit): number {
  // …and a RESISTANT unit takes the hero duration too — that is what Resistant Skin IS:
  // "effects last on resistant units as long as they would last on heroes" (Liquipedia).
  // Ensnare's 9 seconds become 3 on a Mountain Giant, a Tauren, an Avatar of Vengeance.
  // A CREEP of level 6 or more is resistant by LEVEL alone, with nothing on its card to say
  // so: patch 1.03's own note, "All creeps of level 6 or higher now have Hero magic
  // resistance" (quoted on Wowpedia's Creep page, whose own words are "Negative spells cast
  // on a 6+ creep will last shorter compared to lower levels").
  // The whole test is `resistsLikeHero` (sim/targeting.ts), shared with every on-hit effect.
  return resistsLikeHero(target) && lvl.heroDuration > 0 ? lvl.heroDuration : lvl.duration;
}
/** The share of its heal that Holy Light / Death Coil DEALS on the other polarity — "or deal
 *  half damage to an enemy Undead unit" (`[AHhb]`), "or deal half damage to an enemy living
 *  unit" (`[AUdc]`). The tooltip's word, not a column: the row has only the one DataA. */
export const POLARITY_DAMAGE_SHARE = 0.5;
/** The most bodies a Thunder Clap, a War Stomp, a Frost Nova or one look of a wave takes in: 65 on a
 *  spot leave one untouched ("Everything about AoE Damage", 0:55, 3:32, 5:24). No row states it. */
export const MAX_AREA_TARGETS = 64;
/** Read dataX (a=0..i=8); NaN-safe default. */
function d(lvl: AbilityLevel, i: number, def = 0): number {
  const v = lvl.data[i];
  return v === undefined || Number.isNaN(v) ? def : v;
}

/**
 * The line-wave family's "Maximum Damage" — DataB on Shock Wave (`Osh2`) and on Carrion
 * Swarm and Breath of Fire, which share one meta row (`Ucs2` "Max Damage", `useSpecific =
 * AUcs,ANbf,…` in AbilityMetaData), named in `UI\WorldEditStrings.txt`: the
 * TOTAL one wave may deal across everything it reaches (900 at Shock Wave's rank 1 — twelve
 * units' worth). `allowance` is the wave's own (`ctx.wave`, which the world carries from body
 * to body), or a local one for the artless fallback's sweep; what is left is spent body by
 * body in the order the front reaches them, and a unit reached after it is gone takes nothing
 * (issue #358 — Shock Wave and Breath of Fire never spent theirs). The look of a travelling wave
 * that outruns the cap splits it evenly, in whole points (`share`, tickWaveProjectile). A row with
 * NO maximum (0) caps nothing, as a Rain of Fire's "Maximum Damage per Wave" of 0 does.
 */
function waveAllowance(ctx: CastContext, cap: number): { budget: number; share?: number } {
  return ctx.wave ?? { budget: cap };
}
function spendWave(allowance: { budget: number; share?: number }, cap: number, dmg: number): number {
  if (cap <= 0) return dmg;
  if (allowance.share !== undefined && allowance.share < dmg) {
    allowance.budget = 0; // the look that outruns the cap is the last one
    return Math.floor(allowance.share);
  }
  return Math.min(dmg, Math.max(0, allowance.budget));
}
/** …and what came off the cap is what the blow really DID: a hero's resistance leaves the rest of it
 *  to whoever is reached next (tools/abilities-lab A 337: 300 less 100 less a Blademaster's 70). */
function spendDealt(api: SpellApi, allowance: { budget: number }, t: SimUnit, dmg: number, sourceId: number): void {
  allowance.budget -= Math.min(dmg, api.spellDamage(t, dmg, sourceId));
}

/**
 * The BREATH family's wave — Breath of Fire (`ANbf`, and the creep's `ACbc` under it) and Breath
 * of Frost (`ACbf`). DataA on everything the breath reaches, out of the DataB cap the wave group
 * spends (spendWave), and a burn wearing the row's own `BuffID1`: DataE a second for Dur. Fire
 * burns only what Drunken Haze has soaked; frost burns whatever it touches (`burnAll`).
 */
function breath(api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number, ctx: CastContext, burnAll: boolean): void {
  const lvl = def.levelData[rank - 1];
  // dataB is Carrion Swarm's `Ucs2` "Max Damage" (the meta row is shared, `useSpecific =
  // AUcs,ANbf,…`; 480/720/1080 in 1.30.4) — the family's cap (spendWave).
  // The cap is on the breath's own blow; the burn it lights is a buff of its own and is not
  // spent out of it.
  const cap = d(lvl, 1, 0);
  const allowance = waveAllowance(ctx, cap);
  const hit = (t: SimUnit) => {
    if (!api.hostile(caster, t)) return;
    const soaked = burnAll || t.buffs.some((b) => b.group === "haze" && b.timeLeft > 0);
    const dmg = spendWave(allowance, cap, d(lvl, 0, 65));
    if (dmg > 0) spendDealt(api, allowance, t, dmg, caster.id);
    const dps = d(lvl, 4, 0);
    if (t.hp > 0) mark(api, t, buffIdOf(def, rank), WAVE_MARK, caster.id);
    if (soaked && dps > 0 && t.hp > 0) {
      api.applyBuff(t, { kind: "dot", group: def.code === "ACbf" ? "breathoffrost" : "breathoffire", timeLeft: dur(lvl, t) || 5, sourceId: caster.id, value: dps, undispellable: true, ...fx(def) });
    }
  };
  const swept = api.getUnit(ctx.targetId);
  if (swept) return hit(swept);
  const dist = d(lvl, 2, 375);
  const half = lvl.area || 125;
  const endWidth = d(lvl, 3, 0) || half; // "Final Area" (waveWidth)
  // The breath's `Missileart`, flown at its `Missilespeed` (1050 for both) — the wave itself.
  if (api.launchWave(caster, def, rank, { tx: ctx.x, ty: ctx.y, dist, halfWidth: half, endWidth, budget: cap })) return;
  for (const t of lineTargets(api, caster, def, ctx.x, ctx.y, dist, half, endWidth)) hit(t);
}

/**
 * What a 0.00 Transition Time actually costs — the engine's own reaction delay, and the
 * shortest window in which a unit that has pressed an invisibility is still standing there to
 * be hit.
 *
 * NOT a value the game states. Nothing in the install carries a reaction-delay field, so per
 * AGENTS.md this has to be said out loud: 0.25 is OURS, taken from the behaviour the sources
 * in `invisTransition` describe rather than from a column.
 */
const INVIS_REACTION = 0.25;

/**
 * How long an invisibility takes to COME ON: the ability's own transition column, or — for a
 * row that states none — `INVIS_REACTION`.
 *
 * Two of the four invisibilities state the fade themselves and keep it, whatever its size:
 * Wind Walk `[AOwk]` DataA "Transition Time" 0.6, Shadow Meld `[Ashm]` DataA "Fade Duration"
 * 1.5 (and its instant variant `Sshm`'s 0.1). The other two state nothing — the Sorceress's
 * `[Aivs]` reads DataA1 = 0, and the Potions' `[AIvi]` row has no Data column at all — and
 * those are what this is for. A 0.00 transition does NOT mean "gone on the frame the button
 * was pressed": the field is the World Editor's `Data - Transition Time (sec)`, and the engine
 * finalises a true 0.00 on its own ~0.25 s reaction-delay loop, leaving a window in which the
 * unit already has the movement speed and the collision subversion but is still perfectly
 * targetable — a shot already in the air lands, and an attack ordered inside the window
 * connects.
 *   hiveworkshop 370226 "Wind Walk without invisibility"
 *   hiveworkshop 332725 "Windwalk with 1 transition time…"
 *   us.forums.blizzard.com/en/warcraft3/t/patch-300-suggestions/37928
 *
 * A STATED fade is the game's and is never overridden, which is why this is not a `max`: the
 * data wins wherever the data speaks (AGENTS.md), and it only stays silent for a zero.
 *
 * The window is not cosmetic: it is what makes an invisibility a decision rather than a dodge,
 * and — for Wind Walk — it is what the Backstab Damage is paid for. The bonus rides on the
 * fade having LANDED (world.ts breakInvisibility asks the buff's own `delay`), so a blow
 * struck inside the transition still gives the unit away and carries nothing.
 */
export function invisTransition(seconds: number): number {
  return Number.isFinite(seconds) && seconds > 0 ? seconds : INVIS_REACTION;
}

/**
 * The `invisible` buff GROUP each self-cast invisibility lays on its caster, by ability code.
 *
 * One table rather than a string typed twice, because two places have to agree about it: the
 * handler that applies the buff, and the rule that refuses the button while it is in force
 * (`SimWorld.alreadyHidden`). A Blademaster who is already wind walking may not wind walk —
 * the press would restart a fade that is already running and pay 75 mana for it — so the card
 * greys the button and every other door in refuses the order, while the COOLDOWN goes on
 * running underneath exactly as it does in the game (`[AOwk] Cool1` = 5s against a `Dur1` of
 * 20-50s, which is why the button comes back up long before the walk ends).
 *
 * Only the SELF casts are here. The Sorceress's `[Aivs]` and the Potions hide somebody the
 * caster chose, so "you are already hidden" is not a fact about the presser at all.
 */
/** Faerie Fire's mark, which also lights the ground round its wearer for who cast it (SimBuff.sight). */
export const FAERIE_FIRE_GROUP = "faeriefire";
/** The buff group Bladestorm puts on the Blademaster for its whole run — its spell immunity,
 *  and the flag that switches his Critical Strike off (world.ts rollCriticalStrike). */
export const BLADESTORM_GROUP = "bladestorm";
/** How many times a second the storm cuts. No column says: read off footage of the real client at 30
 *  frames a second, where the bars of two Grunts in a storm each step down every 6th frame, 0.2 s
 *  apart for as long as they stand in it, by about 28 of 700 (a fifth of the patch's 140 a second). */
const BLADESTORM_BITES = 5;
export const SELF_INVIS_GROUP: Record<string, string> = {
  AOwk: "windwalk", // Wind Walk
  Ashm: "shadowmeld", // Shadow Meld — a stance, and re-taking one you are already in is a no-op
};

/** Blizzard and Rain of Fire are the SAME engine ability with different numbers:
 *  MPQ Units\AbilityMetaData.slk gives their Data columns one shared row
 *  (`useSpecific=ahbz,acbz,anrf,acrf`), so both read
 *    DataA "Number of Waves"  DataB "Damage"  DataC "Number of Shards"
 *    DataD "Building Reduction"  DataE "Damage Per Second"  DataF "Maximum Damage per Wave".
 *  The gap between waves is the row's CASTING TIME (`Cast1`): 1 on both, at every rank, which
 *  is Liquipedia's "Wave Duration: 1 second" and why Blizzard's 6 waves fill its 6s channel
 *  and cooldown exactly. See `waveSchedule` for how that was settled. */
/** The buff group both Potions of Invulnerability put on the drinker (`AIvu`, world.ts
 *  applyItemAbility) — named once because Starfall takes it off again (SPELL_HANDLERS.AEsf). */
export const ITEM_INVULN_GROUP = "item:invuln";

export const WAVE_FIELDS = new Set(["AHbz", "ANrf"]);

/**
 * The damage fields (base `code`) whose damage REACHES a spell-immune unit. Every other field
 * is spared by it (world.ts landWave).
 *
 * Immunity is decided by the ability's DAMAGE TYPE, which the Object Editor cannot change —
 * Hive "Spell/Ability Damage Types and what they mean" (thread 316271, Bribe with Tasyen,
 * every damaging ability tested): Magic, Fire, Cold, Force and the rest "Cannot damage spell
 * immune"; Normal and Enhanced "can affect Spell immune" but not Ethereal; Universal affects
 * both. Liquipedia's Damage Calculation page says the same of the two ends ("Spell immune
 * units take no damage from magic damage", "Universal damage … also affects spell immune
 * units. Most damaging ultimates have damage type universal"). Of the fields we run:
 *
 *   Universal  AUdd Death and Decay · AEsf Starfall · ANst Stampede · AOeq Earthquake
 *   Normal     ANvc Volcano         (so it also passes through Ethereal — see its handler)
 *   Enhanced   AOww Bladestorm      (likewise)
 *   spared     AHbz Blizzard (Cold) · ANrf Rain of Fire, AHfs Flame Strike (Fire) ·
 *              ANcs Cluster Rockets (Force)
 *
 * The thread's Monsoon and Doom are Universal too; neither is a field here. Burning Oil (`Abof`) is
 * from "Resistant Skin and Spell Immunity"'s board: it burns a Dryad like anybody else.
 */
export const FIELD_PIERCES_SPELL_IMMUNITY = new Set(["AUdd", "AEsf", "ANst", "AOeq", "ANvc", "AOww", "Abof"]);
/**
 * Wave schedule for a repeating area field, shared by the spell handler (which registers the
 * field) and `channelDuration` (which locks the caster for exactly as long as the waves run)
 * so the two can never drift apart. Rain of Fire's Duration column is its BURN duration (3s),
 * not its channel — the channel is waves × the gap, which is why both spells must come
 * through here rather than read `duration`.
 *
 * **The gap is `Cast1`, the row's Casting Time** — one wave takes one Casting Time. This used
 * to be a constant 1 "fixed in the engine, in no data file", because the two stock rows agree
 * with it: `[AHbz]` and `[ANrf]` are the only wave spells whose Cast is 1, at every rank, and
 * their waves are a second apart. A map that builds on Blizzard is what tells the two readings
 * apart, and DotA v6.71b's own `AbilityData.slk` does it 38 times over:
 *
 *     A06P Upheaval      DataA 10   Cast 1    a real ten-second channel
 *     A15S Decay         DataA 10   Cast -    instant in the real client (the developer's own
 *     A0QE Vacuum        DataA 10   Cast -    observation of Decay; Vacuum and Smoke Screen are
 *     A0RG Smoke Screen  DataA 10   Cast -    the same row shape and the same instant spells)
 *
 * Ten waves and nothing else separates Decay from Upheaval but the Casting Time, so ten waves
 * of no time at all is no channel: the caster is free when the cast is done.
 *
 * **And the gap is ALL it is: it is not waited out in front of the first wave as well.** Both
 * spells were recorded off the real client at 60 fps (Archmage, then Pit Lord, rank 1): the mana
 * goes exactly one unit Cast Point after the order is taken up (0.30 s and 0.75 s), the first wave
 * is thrown on that instant, and the rest follow it a second apart. Adding the column to the
 * wind-up too (world.ts CAST_TIME_IS_NOT_A_WINDUP) started the rain one second late.
 */
export function waveSchedule(lvl: AbilityLevel): { waves: number; interval: number } {
  return { waves: d(lvl, 0, 6), interval: Math.max(0, lvl.castTime || 0) };
}

/** How long a Volcano stands, and so how long it is channelled (`channelDuration`): `Nvc2 "Wave
 *  Count"` × `Nvc3 "Wave Interval"`, from the press. */
export function volcanoLength(lvl: AbilityLevel): number {
  return Math.max(1, Math.round(d(lvl, 1, 8))) * (d(lvl, 2, 5) || 5);
}

/** Blizzard / Rain of Fire: register the repeating wave field both of them are.
 *  Every number comes from the shared data row (see WAVE_FIELDS); `defaultDamage`
 *  only covers a custom ability that left DataB blank. */
function waveField(api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number, ctx: CastContext, defaultDamage: number): void {
  const lvl = def.levelData[rank - 1];
  const { waves, interval } = waveSchedule(lvl);
  const dps = d(lvl, 4, 0); // DataE — Rain of Fire burns, Blizzard's is 0
  const damagePerWave = d(lvl, 1, defaultDamage);
  const art = fieldArt(def);
  // A row with no damage, no burn and no art is a field of NOTHING: the map wanted this
  // ability's targeting circle and its cast, and does the work in its own trigger (DotA's
  // Decay). There is no field to register, and registering one would land ten zero-damage
  // waves on everything in the circle, each a "unit is damaged" event for the map's own damage
  // triggers to answer. How long the caster channels is `waveSchedule`'s, as for any wave spell.
  if (damagePerWave <= 0 && dps <= 0 && !art) return;
  api.addSpellField({
    code: def.code,
    x: ctx.x,
    y: ctx.y,
    area: lvl.area || 200,
    damagePerWave,
    waves,
    interval,
    casterId: caster.id,
    art,
    loopSound: fieldLoop(def),
    artPerWave: Math.max(0, d(lvl, 2, 6)), // DataC "Number of Shards": 6/7/10 by rank; 0 draws none
    artGap: SHARD_GAP,
    waveSound: true,
    impactDelay: SHARD_FALL,
    buildingReduction: d(lvl, 3, 0), // DataD
    maxDamagePerWave: d(lvl, 5, 0), // DataF (0 = uncapped)
    dot: dps > 0 ? { dps, duration: lvl.duration || 3, heroDuration: lvl.heroDuration || lvl.duration || 3, group: def.code, art: def.buffArt, buffId: buffIdOf(def, rank), level: buffLevel(def, rank) } : undefined,
    mark: buffAt(def, 1, rank), // `BHbd,BHbz` and `BNrd,BNrf`
  });
}

/** Seconds a spell that is over at once leaves its buff on whom it touched: a wave (Carrion Swarm,
 *  Breath of Fire), a Heal, an Obsidian Statue's pulse. In no table; read off the 1.30.4 client
 *  (tools/abilities-lab, group A). */
const WAVE_MARK = 0.4;
const HEAL_MARK = 2;
const REPLENISH_MARK = 1.1;

// --- targeting helpers (shared by the hero spell handlers) -----------------
//
// Every one of these takes the ability's own `def`, because WHAT a spell may strike is in
// its data (`targs1`) and nowhere else: `api.admits` is the single reader (World.targsAdmit),
// shared with single-target casts, spell fields and orbs. A handler states only the half the
// data does NOT carry — allegiance for the hardcoded enemies-only nukes, which name none.

/** Live enemies of `caster` within `radius` of a point, filtered by the ability's own
 *  Targets Allowed (so Fan of Knives' `air,ground,organic` spares a tower and War Stomp's
 *  `ground,organic` spares a Gargoyle), and never the caster. */
function enemiesInArea(api: SpellApi, caster: SimUnit, def: AbilityDef, x: number, y: number, radius: number): SimUnit[] {
  return api.unitsInArea(x, y, radius).filter((t) => t !== caster && api.hostile(caster, t) && api.admits(def, t) && !t.invulnerable);
}

/** Living allies of `caster` within `radius` of a point (optionally including the caster),
 *  filtered by the ability's Targets Allowed the same way. */
function alliesInArea(api: SpellApi, caster: SimUnit, def: AbilityDef, x: number, y: number, radius: number, opts: { self?: boolean } = {}): SimUnit[] {
  return api.unitsInArea(x, y, radius).filter((t) => (opts.self || t !== caster) && api.ally(caster, t) && api.admits(def, t) && api.allows(caster, def, t)
    && !immuneToBuff(caster, t, def.code));
}

/** Units struck by a line from the caster toward (tx,ty): `length` long, `halfWidth` round its front
 *  at the start and `endWidth` at the end (waveReaches), and admissible to the ability. Powers the
 *  line nukes that have no missile to carry them. */
function lineTargets(api: SpellApi, caster: SimUnit, def: AbilityDef, tx: number, ty: number, length: number, halfWidth: number, endWidth = halfWidth): SimUnit[] {
  const dx = tx - caster.x;
  const dy = ty - caster.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const out: SimUnit[] = [];
  // Query a circle covering the whole segment, then keep units near the axis.
  for (const t of api.unitsInArea(caster.x + ux * (length / 2), caster.y + uy * (length / 2), length / 2 + Math.max(halfWidth, endWidth) + 64)) {
    if (t === caster || !api.admits(def, t)) continue;
    const rx = t.x - caster.x;
    const ry = t.y - caster.y;
    const forward = rx * ux + ry * uy;
    const perp = Math.abs(rx * uy - ry * ux);
    if (waveReaches({ dist: length, halfWidth, endWidth }, forward, perp, t.radius, 0, length)) out.push(t);
  }
  return out;
}

/**
 * How far round its front a wave catches after `s` of its run: a CIRCLE that grows from the row's
 * `Area1` to its `Ucs4`/`Nbf4`/`Osh4` "Final Area" (Carrion Swarm 100 to 300, Breath of Fire 125 to
 * 300, a Shockwave 125 to 125). Read off the 1.30.4 client, tools/abilities-lab A 41-337: a Swarm
 * takes the body 150 off its line at 450 and the one 220 off it at 600, in the order and at the
 * moments that circle reaches them.
 */
export function waveWidth(w: { dist: number; halfWidth: number; endWidth?: number }, s: number): number {
  return w.halfWidth + ((w.endWidth ?? w.halfWidth) - w.halfWidth) * (w.dist > 0 ? Math.min(1, Math.max(0, s / w.dist)) : 1);
}

/** Whether a wave's front, going from `from` to `to` along its line, comes to a body of `radius`
 *  standing `forward` along it and `perp` off it. */
export function waveReaches(w: { dist: number; halfWidth: number; endWidth?: number }, forward: number, perp: number, radius: number, from: number, to: number): boolean {
  const steps = Math.max(1, Math.ceil((to - from) / 16));
  for (let i = 0; i <= steps; i++) {
    const s = from + ((to - from) * i) / steps;
    if (Math.hypot(forward - s, perp) <= waveWidth(w, s) + radius) return true;
  }
  return false;
}

/** Build a bounce chain of up to `count` targets, each the nearest unvisited valid
 *  unit within `jumpRange` of the previous (Chain Lightning) — or, with `worst`, the most HURT one.
 *  Healing Wave's "secondary and later targets … prioritize units with the lowest health in the area"
 *  (Liquipedia, Shadow Hunter), and it is the share of life left that counts: both clients leave a
 *  Priest at 185.7 of 370 beside the first body for a Footman at 210.7 of 420 across the field, and
 *  come back to the Priest third (tools/abilities-lab A 34, A 308).
 *
 *  `wantHostile` is the side the chain walks down: enemies (Chain Lightning), allies
 *  (Healing Wave) — or `"any"`, which the Wand of Neutralization needs and which its own
 *  `targs1` states outright (`air,ground,friend,self,enemy,invu,vuln`: a dispel stream does
 *  not care whose magic it is bouncing through). */
function chainFrom(api: SpellApi, caster: SimUnit, def: AbilityDef, first: SimUnit, count: number, jumpRange: number, wantHostile: boolean | "any", wants?: (t: SimUnit) => boolean, worst = false): SimUnit[] {
  const chain = [first];
  const visited = new Set<number>([first.id]);
  let cur = first;
  while (chain.length < count) {
    let best: SimUnit | null = null;
    let bestD = Infinity;
    let bestLife = Infinity;
    for (const t of api.unitsInArea(cur.x, cur.y, jumpRange)) {
      // A spell-immune body is no link of a hostile chain: the bolt goes past it to the next, and is
      // not spent on it (tools/abilities-lab A 31, both clients).
      if (wantHostile === true && t.magicImmune) continue;
      if (visited.has(t.id) || (t === caster && !wants) || !api.admits(def, t) || (wants && !wants(t))) continue;
      if (wantHostile !== "any" && (wantHostile ? !api.hostile(caster, t) || t.invulnerable : !api.ally(caster, t))) continue;
      // The bolt leaps only to what the caster's side can SEE: three Footmen in the fog behind the
      // one struck are left alone until a Far Sight is over them ("Everything about Spells beyond
      // Visibility", 1:16).
      if (wantHostile === true && !api.sees(caster, t.x, t.y)) continue;
      const dd = Math.hypot(t.x - cur.x, t.y - cur.y);
      const life = worst ? t.hp / t.maxHp : 0;
      if (life < bestLife || (life === bestLife && dd < bestD)) {
        bestLife = life;
        bestD = dd;
        best = t;
      }
    }
    if (!best) break;
    visited.add(best.id);
    chain.push(best);
    cur = best;
  }
  return chain;
}

/** The bolt ids an ability strings (issue #97): `[primary, secondary]` — the caster→first
 *  bolt and the target→target one. The profile lists them in that order
 *  (`LightningEffect=CLPB,CLSB`); an ability that names only one uses it for both. */
function bolts(def: AbilityDef): [string, string] {
  const primary = def.lightning[0] ?? "";
  return [primary, def.lightning[1] ?? primary];
}

/** The Drain's buff rows, by ROLE then by flavour (both, life, mana) — the order its
 *  `BuffID1` list is written in (`Bdcb,Bdcl,Bdcm,Bdtb,Bdtl,Bdtm,Bdbb,Bdbl,Bdbm`,
 *  Units\AbilityData.slk). The `icon` trio carries no model at all: those rows exist only to
 *  put BTNLifeDrain / BTNManaDrain on the info card, which is why they are named apart from
 *  the two that do have art. See src/sim/spells.ts AHdr and docs/spell-fx.md. */
const DRAIN_BUFFS = {
  caster: ["Bdcb", "Bdcl", "Bdcm"],
  target: ["Bdtb", "Bdtl", "Bdtm"],
  icon: ["Bdbb", "Bdbl", "Bdbm"],
} as const;

/** The lightning tag a caster's drain tether carries, so an interrupted channel can cut it. */
export function drainTag(casterId: number): string {
  return `drain:${casterId}`;
}

/** The buff group every drain effect shares — the handle world.ts uses to strip a broken
 *  channel's damage-over-time, heal-over-time and buff art off both ends at once. */
export const DRAIN_GROUP = "drain";
/** The Scroll and Rune of Speed, whose haste SETS the speed instead of adding to it. */
export const TOP_SPEED_GROUP = "item:topspeed";
/** The buff group a Cannibalize meal carries, so a broken channel strips that and nothing else. */
export const CANNIBALIZE_GROUP = "cannibalize";
/** The non-stacking key the two halves of a Possession wear — the hold on the body and the
 *  vulnerability on the Banshee. One key so `SimWorld.stripPossession` can lift both off in a
 *  single pass, when the soul changes hands or the channel is broken. */
export const POSSESSION_GROUP = "possession";
/** …and the key its WARD wears: the body's invulnerability and magic immunity, which outlast the
 *  hold by the soul's flight and so cannot come off in the same pass (SimWorld.releaseSoul). */
export const POSSESSION_WARD_GROUP = "possession:ward";

/** Seconds between a chain's bounces. Chain Lightning and Healing Wave visibly WALK down
 *  their chain rather than lighting every link at once, but — unlike Finger of Death
 *  ("Graphic Delay") and Mana Burn ("Bolt Delay") — their ability rows name no interval, so
 *  the engine hardcodes one and so do we. Presentation only: the damage/heal is applied to
 *  the whole chain on cast, as it already was. */
const CHAIN_BOUNCE_DELAY = 0.25; // the 1.30.4 client's victims are 0.25 s apart (tools/items-lab E)

/** String a chain's lightning: the primary from the caster to the first link, a secondary
 *  between each pair after it, each one bounce later. */
function chainBolts(api: SpellApi, caster: SimUnit, def: AbilityDef, chain: SimUnit[]): void {
  const [primary, secondary] = bolts(def);
  let prev = caster;
  chain.forEach((u, i) => {
    api.emitLightning(i === 0 ? primary : secondary, prev, u, 0, i * CHAIN_BOUNCE_DELAY, undefined, i > 0);
    prev = u;
  });
}

/** Summon `count` copies of a unit for the caster, each facing the way HE faces and put down
 *  `Area1` ahead of him (200 on every stock row: the Water Elemental, the wolves, the figurines),
 *  the first exactly there and the rest on the free ground round it (MapViewerScene.summonSpot).
 *  Read off the 1.30.4 client: Book of the Dead, the figurines and the staffs pressed facing 0, 90
 *  and 200 (tools/items-lab G). There is no fan.
 *
 *  The PHOENIX is no summoned unit to anything that asks: UNIT_TYPE_SUMMONED is false of it on the
 *  1.30.4 client, first body and hatched alike, where Misha, called for good too, answers true
 *  (tools/abilities-lab A 11, A 300). */
function summonMany(api: SpellApi, caster: SimUnit, def: AbilityDef, unitId: string, x: number, y: number, count: number, durationSec: number, atPoint = false, cloakAfter?: number, tornado?: boolean, ward = false, rank = 1): void {
  if (!unitId) return;
  const art = summonArt(def);
  // A WARD faces the viewer whoever plants it (Healing, Sentry, the Monster Lure: 270 every time),
  // and so does whatever else is called to a POINT: a Tornado, a Treant, a Pocket Factory.
  const facing = ward || atPoint ? (3 * Math.PI) / 2 : caster.facing;
  const ahead = lv(def, rank)?.area || undefined;
  for (let i = 0; i < Math.max(1, count); i++) {
    api.requestSummon(unitId, x, y, facing, caster.owner, caster.team, durationSec, caster.id, art, atPoint, false, cloakAfter, tornado, { ...(atPoint ? {} : { ahead }), ...(def.code === "AHpx" ? { notSummon: true } : {}) });
  }
}

/** How many bodies one cast makes, for the rows that say so in DataA. `AbilityMetaData.slk` `Hwe2`
 *  is one column shared by the Water Elemental, the owl Scout, the Beastmaster's three, the Serpent
 *  Ward, the Phoenix and Watery Minion; Vengeance's `Esv1` and Monster Lure's `imo1` sit in the same
 *  place. Every stock row says 1 but Watery Minion's, so a written-out 1 looked right until a map
 *  changed it: The Phoenix Flames' Supply Base calls five gold workers off a Sea Elemental row and
 *  six tree cutters off a Hawk row, and got one of each. */
function summonedCount(lvl: AbilityLevel): number {
  return Math.max(1, Math.round(d(lvl, 0, 1)));
}

/** How long a summon stands, in seconds — and 0 is "until it is killed", not a missing number.
 *  The game's own permanent summon says so: `[Arsg]` "Rexxar - Summon Bear" is `AOsf` with
 *  Dur1 = HeroDur1 = 0 beside the Far Seer's 60, and a map's edit to 0 means the same (Founders
 *  of the North's "Call Enekk" is an `Arsg`). A 60-second fallback here put a clock on both. */
function summonLife(lvl: AbilityLevel): number {
  return lvl.heroDuration || lvl.duration || 0;
}

/** The pair of effects a summoning ability gives its summons: the burst each unit
 *  materializes in, and the one that replaces it when it leaves.
 *
 *  Both come straight from the data, and neither is where you'd first look:
 *    [AOsf] Specialart = …\FeralSpirit\feralspirittarget.mdl   ← summon
 *    [BOsf] Effectart  = …\FeralSpirit\feralspiritdone.mdl     ← unsummon (on the BUFF)
 *  The Beastmaster's summons (ANsg/ANsq/ANsw) put their summon burst in `TargetArt`
 *  instead of `Specialart`, hence the fallback. Nothing here may default to Undead's
 *  `Unsummon\UnsummonTarget.mdl` — that is the acolyte's *Unsummon Building* art and has
 *  nothing to do with a summon expiring (it was hardcoded here, and looked very wrong on
 *  a wolf). A summon with no art in the data simply leaves without one. */
function summonArt(def: AbilityDef): { summon: string; unsummon: string } {
  return { summon: def.specialArt || def.targetArt, unsummon: def.buffEffectArt };
}

/** Summoned-unit ids for abilities whose unit isn't in the SLK `unitid` column
 *  (it lives in a data string we parse only as a number). Verified in the MPQ. */
const SUMMON_FALLBACK: Record<string, string> = {
  AUcb: "ucs1", // Carrion Beetles → Carrion Beetle (dataC string in the SLK)
  ANef: "npn1", // Storm, Earth & Fire — only for a row whose DataA list is empty (see its handler)
};

/** The spells whose legal targets are a POLARITY, not a flag list. `targs1` can say
 *  "organic, not self" but it has no way to say "a friendly living unit or an enemy
 *  Undead one" — so the engine hardcodes that rule and gives each of these its own
 *  error string in commandstrings.txt (Holybolttarget/Deathcoiltarget), which is how we
 *  know the rule is the ability's and not the data's. `healsUndead` says which side the
 *  Undead are on; the handlers below apply the same split to decide heal vs. damage.
 *
 *  "Undead" is the CLASSIFICATION (`SpellApi.undead`), never the race (issue #352): 26 units
 *  carry `undead` in UnitBalance's `type` with a race that is not — the creep Skeletons and
 *  Ghosts (`nske`, `ngh1`…), the Revenants, the Draenei ghosts `ndr1..3` — and a Holy Light
 *  smites them; while the 21 race-undead types whose `type` lacks the word are machines
 *  (Meat Wagon, Obsidian Statue, the ships — refused by `organic` anyway), the Plague ward,
 *  and a few campaign heroes and critters the classification itself says are not Undead.
 *  Verified in the real game data: AHhb targs1 = "air,ground,organic,notself,invu,vuln,
 *  nonancient" — no allegiance flag at all, so the flags alone would let a Paladin
 *  Holy Light an enemy Footman, which the real game refuses. */
export const POLARITY_SPELLS: Record<string, { healsUndead: boolean; error: string }> = {
  AHhb: { healsUndead: false, error: "Holybolttarget" }, // "Must target friendly living units or enemy Undead units."
  AUdc: { healsUndead: true, error: "Deathcoiltarget" }, // "Must target enemy living units or friendly Undead units."
};

/**
 * THE DISPEL FAMILY, by base code — every button whose job is taking effects OFF a unit.
 *
 * Three codes cover all of it, because the aliases collapse the way the potions' do:
 *
 *     Aprg   Purge            — Shaman `AOpg`, Spirit Walker `ACpu`, the two purge orbs
 *     Adis   Dispel Magic     — Priest `Adis`, **Spirit Walker Disenchant `Adcn`**, `Adsm`
 *     Aadm   Abolish Magic    — Dryad `Aadm`, and `Andm` / `ACdm` / `ACd2`
 *
 * Disenchant is the one worth naming out loud: it is a different ability with a different
 * icon, radius and range, and its `code` IS `Adis` — so it dispatches to Dispel Magic's own
 * handler and is covered by anything keyed on the code, here included.
 *
 *     Advm   Devour Magic     — the Destroyer's, and `ACde` the creep copy
 *
 * Devour Magic is the fourth: the same blind circle as Dispel Magic (every unit in `Area1`,
 * summons damaged), with the Destroyer PAID for each unit it eats magic off. Who pays is the
 * same polarity `worthDispelling` reads — enemy buffs and allied debuffs (see `Advm` below) —
 * so an aim that asks `worthDispelling` is also an aim at the Destroyer's mana.
 */
export const DISPEL_CODES = new Set(["Aprg", "Adis", "Aadm", "Advm", "Adch"]);

/**
 * IS THERE ANYTHING ON THIS UNIT WORTH DISPELLING? — the one reading the whole family shares.
 *
 * A dispel is the only spell in the game that does nothing at all to a target with nothing on
 * it, which is why "is it legal" is not enough of a gate for one: a Purge at whatever stands
 * nearest is 75 mana for a three-second slow, and a Dryad's Abolish Magic autocast firing at
 * every passing Footman empties her bar for nothing.
 *
 * `ours` says which side of the target we are on, and it is what makes this ONE function
 * instead of two. A dispel cuts both ways and the handlers say so — `Adis` clears every unit
 * in its circle without asking allegiance — so:
 *
 *  · **theirs** (`ours` false): a SUMMON, which the handlers destroy or damage outright
 *    (`isSummon` is the sim's own test — see `Aprg`, `Adis` and `Aadm` above, so this
 *    cannot promise a kill the cast will not deliver), or a POSITIVE effect;
 *  · **ours** (`ours` true): a NEGATIVE effect — Entangling Roots on a Huntress, a Slow, a
 *    Cripple. Never a summon: our own Water Elemental is something a dispel would KILL, so it
 *    is a reason not to cast rather than a reason to.
 *
 * And polarity is not in the data to be read. `AbilityBuffData.slk`'s only flag is `isEffect`,
 * and it is 0 for Bloodlust, Inner Fire, Unholy Frenzy, Slow and Cripple alike. What IS
 * knowable is WHO PUT IT THERE: a buff hung by the bearer's own side is one they wanted, and
 * one hung by the other side is one they did not. That is the whole rule, and it needs no table
 * — Entangling Roots (`AEer`, a `root` plus a `dot`, both carrying their caster's `sourceId`)
 * is read as a debuff on our Huntress by exactly the same line that reads Bloodlust as a buff
 * on their Grunt.
 *
 * Two exclusions, both because the cast would achieve nothing: a buff that `survivesDispel` (Doom,
 * a poison, a frost slow, every stun… — `dispelUnit` keeps exactly those), and an AURA, which is a buff with `timeLeft` Infinity and
 * is therefore back the tick after the dispel lands. A buff whose source is GONE — a Bloodlust
 * from a dead Shaman — cannot be placed and does not count; that is the safe direction, since
 * the cost of missing one is a dispel not cast.
 *
 * `auto` says the question is being asked FOR AN AUTOCAST, and it takes the SUMMON away: the
 * game's own `MiscGame.txt` [Misc] `AbolishMagicDispelSmart` = 1 is what says the toggle is a
 * smart dispel, and the behaviour behind that flag is the one players know — a Dryad left on
 * autocast strips buffs (a debuff off an ally, a buff off an enemy) and leaves the Water
 * Elementals alone until you point her at one yourself. Killing a summon is a decision about
 * the fight and costs the same 75 mana as taking a Bloodlust off, so it stays the manual
 * press's. Abolish Magic (`Aadm`) is the only member of the family with a toggle at all, so
 * this is its rule in practice whatever the other two codes are asked.
 *
 * It is the MELEE file that says 1. Every custom copy says **0** — a custom map's autocast is a
 * plain dispel and will take a summon off the field — so the flag is read through `miscGame`
 * rather than off `MISC_GAME`, and the data set underfoot answers it (docs/editions.md).
 */
/**
 * Does this buff SURVIVE a dispel? Four kinds do: the one flagged `undispellable`, an AURA's (the
 * developer's rule, of every dispel there is: it is worn for as long as its holder stands near, and
 * a dispel has nothing to take — stripped, it only blinked off until the next `applyAuras` pass), the
 * frost Slowed buff (`SLOWED_BUFF`, "dispellable=no"), and every STUN — the developer's rule, "stun cannot be removed via dispel": a Storm Bolt, a War
 * Stomp or a Bash holds for its whole duration whatever Dispel Magic, Abolish Magic, Purge,
 * Devour Magic or a scripted auto-dispel lands on it. The one stun that DOES go is the Staff of
 * Sanctuary's (`untilHealed`), because it is half of a pair that ends together: its other half
 * is the regeneration that is dispelled, and keeping the stun alone would pin the unit until
 * something else happened to heal it.
 *
 * CYCLONE wears the stun kind and is the one exception (`NOT_A_STUN`): its row says so in its
 * only Data column (`[Acyc] DataA "Can Be Dispelled"` = 1 — taking a cycloned ally down is what
 * a dispel is famous for). POSSESSION's hold is NOT excepted — the developer's word, it cannot
 * be dispelled either.
 *
 * A DRAIN's halves survive too (`DRAIN_GROUP`: Drain Life, Siphon Mana, Aerial Shackles' damage).
 * They are not an effect the drain LEFT on its victim but the running rates of a CHANNEL its
 * caster is still holding, which ends by the channel's own rules (range, a stun, a silence —
 * `SimWorld.tickDrains`). Read as an enemy's debuff, a Forest Troll Shadow Priest being drained
 * in Test Area autocast Abolish Magic on itself with nothing on it to take.
 *
 * `undispellable` is set where the buff is applied, and it is carried by:
 *  · Doom ("This spell cannot be dispelled");
 *  · the rest of Liquipedia's Dispel roll-call of debuffs nothing removes — Thunder Clap
 *    (and the creeps' Slam, the same handler), Acid Bomb, Shadow Strike, and three BURNS: Breath of
 *    Fire's and Breath of Frost's (`breath`), and Rain of Fire's (world.ts `landWave`), which every
 *    wave lights again: a Shadow Priest standing in one Abolished itself until its mana was gone;
 *  · every POISON — the developer's rule, a dispel does not cure a poison: Slow Poison,
 *    Envenomed Spears, Poison Sting, Poison Arrows and the Orb of Venom, both halves
 *    (world.ts `applyPoison`).
 *  · what a standing FIELD holds on whoever is in it — Cloud and the maps' smoke bombs built on
 *    it, Tranquility, Healing Spray (world.ts `holdWave`): the next wave puts it back.
 * Being `undispellable` also keeps a buff through an invulnerability wipe
 * (world.ts `clearStatusForInvulnerable`), as that same page says: only Mirror Image
 * removes such effects.
 *
 * One predicate for every door a dispel has — `dispelUnit`, Devour Magic's meal, the JASS
 * `autoDispel` query and `worthDispelling` below — so the autocast never spends mana on an
 * effect the cast would leave standing.
 */
export function survivesDispel(b: { kind: BuffKind; group?: string; buffId?: string; undispellable?: boolean; untilHealed?: boolean; aura?: boolean }): boolean {
  return !!b.undispellable || !!b.aura || b.buffId === SLOWED_BUFF || b.group === DRAIN_GROUP || (b.kind === "stun" && !b.untilHealed && !NOT_A_STUN.has(b.group ?? ""));
}
/**
 * The generic **Slowed** buff, `Bfro` — the BuffID of every frost source in the game: Frost
 * Attack (`Afra`, the Nerubian Tower and the Frost Wyrm), Frost Breath (`Afrb`), Frost Nova,
 * the Orb of Frost and the creep Frost Armors. Liquipedia's buff card (Template:Infobox_Buff/
 * Slowed) states `dispellable=no`, and its page says "The target appears blue, while this buff is
 * active" (rts.ts FROST_TINT). Keyed on the buff ROW rather than on an ability, because that is
 * what the frost sources share — and what a map's own frost ability names too.
 */
export const SLOWED_BUFF = "Bfro";
/** The buff group Frost Armor's shield is worn under — what a melee blow asks the struck unit
 *  for (world.ts `applyFrostArmorChill`). */
export const FROST_ARMOR_GROUP = "frostarmor";
/**
 * Every buff row whose bearer is drawn CHILLED (rts.ts FROST_TINT): the generic Slowed buff
 * above, and Cold / Frost Arrows' own — AbilityData.slk gives `AHca` (the Ranger's Cold Arrows,
 * the Skeletal Marksman's `ACcw`) `BuffID = BHca,Bcsd,Bcsi` and the Sea Witch's Frost Arrows
 * (`ANfa`) `BHca,Bcsd`, never `Bfro`, so keyed on Slowed alone an arrow's slow wore no colour.
 * The arrows draw blue like every other frost slow (the developer's rule). This is the TINT's
 * set only: Cold Arrows' buffs stay dispellable, so `survivesDispel` still asks `SLOWED_BUFF`.
 */
export const CHILL_BUFFS: ReadonlySet<string> = new Set([SLOWED_BUFF, "BHca", "Bcsd", "Bcsi"]);
const NOT_A_STUN: ReadonlySet<string> = new Set(["cyclone"]);

/**
 * Does this buff run on a CLOCK of its own — the kind a dispel actually ends? Not an untimed one
 * (`timeLeft` Infinity: a ward's cloak, a stance) and not an AURA's: an aura buff carries a
 * short refresh clock (world.ts `AURA_REFRESH`) only so that it fades when its holder walks out,
 * and the next `applyAuras` pass puts back whatever a dispel took. Read as timed, every enemy
 * standing beside his own hero was "worth dispelling" — the Kobold Geomancer stood in the fight
 * Abolishing a Devotion Aura that was back half a second later, until its mana was gone (issue
 * #176).
 */
export function clockedBuff(b: { timeLeft: number; aura?: boolean }): boolean {
  return Number.isFinite(b.timeLeft) && !b.aura;
}

export function worthDispelling(t: SimUnit, units: ReadonlyMap<number, SimUnit>, ours = false, auto = false): boolean {
  if (!ours && t.isSummon && !(auto && miscGame("AbolishMagicDispelSmart"))) return true;
  return wearsDispellable(t, units, ours);
}

/** …and its other half: does `t` WEAR a buff a dispel of the right polarity would take — off one
 *  of `ours` what an enemy hung there, off an enemy what his own side did? */
export function wearsDispellable(t: SimUnit, units: ReadonlyMap<number, SimUnit>, ours: boolean): boolean {
  return t.buffs.some((b) => {
    if (survivesDispel(b) || !clockedBuff(b)) return false;
    const src = units.get(b.sourceId);
    if (!src) return false;
    const theirs = src.team === t.team; // hung by the bearer's OWN side
    return ours ? !theirs : theirs;
  });
}

/** Single-target heals that ALWAYS heal whatever they may legally touch. The polarity
 *  spells above heal too, but only their friendly half, so they're judged separately.
 *  A heal that would restore nothing is refused by WC3 rather than wasted (HPmaxed /
 *  UnitHPmaxed) — you cannot burn a Paladin's mana on an undamaged Footman. */
// Priest — Heal; the creeps' Heal (`Anhe`, the code behind `Anh1`/`Anh2` on every Troll
// Priest, Tuskarr Healer and Mur'gul Blood-Gill). A member is refused on a full bar ("Already
// at full health.") and is the one autocast a creep runs outside a fight — leave the creep code
// out and its priests healed nobody but full-health camp-mates, forever. The Obsidian Statue's
// Essence of Blight is NOT one: it takes no target, and its full-bar refusal is
// `replenishRefusal`.
export const HEAL_SPELLS = new Set(["Ahea", "Anhe"]);

/**
 * The spells a MAGIC-IMMUNE unit is closed to from its OWN side too, by base `code`. `[Amim]` is
 * "Renders this unit immune to all spells", and the real client means it of a friend's buff: no
 * Bloodlust, Inner Fire, Roar or Unholy Frenzy on a Destroyer, a Dryad or a Spell Breaker (the
 * developer's observation; Wowpedia's Dryad page says the immunity blocks
 * beneficial magic as well, and that a Dryad gets nothing from Roar).
 *
 * A LIST rather than "everything friendly", because what still works is the larger half and no
 * column tells the two apart: the HEALS ("war3 makes an exception for 'healing' type spells" —
 * Heal, Holy Light, Death Coil, Rejuvenation, Healing Wave), auras, the dispels,
 * Replenish, the staves, loading and repair. Hostile spells never ask this (targetError).
 * Aliases arrive under their base code: the creeps' copies, `AIuf` and `AIls` the items.
 */
const IMMUNE_REFUSES_BUFF = new Set([
  "Ablo", // Bloodlust
  "Ainf", // Inner Fire
  "Aroa", // Roar
  "ANbr", // Battle Roar
  "Auhf", // Unholy Frenzy
  "AUfa", "AUfu", // Frost Armor, and its autocast row
  "Alsh", // Lightning Shield
  "Aams", // Anti-magic Shell
  "Aivs", // Invisibility
  "Aspl", // Spirit Link
  // The board of "Resistant Skin and Spell Immunity" (0:35) adds the sacrifices, Absorb Mana, and
  // two items: a player's own Destroyer is no fuel for a Dark Ritual.
  "AUdr", // Dark Ritual
  "AUdp", // Death Pact
  "Aabs", // Absorb Mana
  "AIda", // Scroll of Protection
  "AIil", // Wand of Illusion
  "AHbn", // Banish — no allegiance in its `targs1`, so it may be aimed at a friend
]);

/** Does `t`'s magic immunity refuse this friendly buff? Asked at the aimed door (`targetError`)
 *  and by the handlers that hand a buff round an area. The caster's own body is let through:
 *  what it does to itself is not a spell cast ON it. */
export function immuneToBuff(caster: SimUnit, t: SimUnit, code: string): boolean {
  return t.magicImmune && t !== caster && IMMUNE_REFUSES_BUFF.has(code);
}

/** Friendly buffs whose AUTOCAST is for a unit that is FIGHTING — Bloodlust (`Ablo`, the
 *  Shaman's, and the code behind the Ogre Magi's `ACbb`): attack speed and movement are worth
 *  nothing to a unit that is not swinging at anybody. Autocast lays it only on an ally that is
 *  itself attacking an ENEMY (a player's or Neutral Hostile's unit or building — never an ally
 *  it was ordered to hit), and never on a WORKER (issue #213, the developer's observation of the
 *  real client). Both are rules of the AUTOCAST, asked in `autocastWants`; a Bloodlust pressed
 *  by hand still goes on whatever `targs1` allows, a Peon included. */
export const FIGHTER_BUFFS = new Set(["Ablo"]);

/** Animate Dead's shape, shared by the Death Knight (`AUan`) and the creeps (`ACad`). */
const animateDeadSpell: Handler = (api, caster, def, rank) => {
  const lvl = def.levelData[rank - 1];
  raiseCorpses(api, caster, def, rank, caster.x, caster.y, {
    durationSec: lvl.heroDuration || lvl.duration || 40,
    invulnerable: d(lvl, 1, 0) !== 0,
    art: def.specialArt || def.casterArt,
    unsummonArt: def.buffEffectArt,
    markBuff: lvl.buffs[0],
    raisedBy: def.id,
    // "Units can no longer be dispelled" (1.35.0): what stands up is no summoned unit to a script or
    // to a Dispel Magic, where 1.30.4's is (tools/abilities-lab H 1753, H 1806 on Reforged).
    notSummon: patchAtLeast("1.35.0"),
  });
};

/** Devour's shape, shared by the Kodo Beast (`Adev`) and the creeps (`ACdv`). The MAX CREEP
 *  LEVEL both rows carry is a target rule (TARGET_RULES, sim/targetRules.ts), not here. */
const devourSpell: Handler = (api, caster, def, _rank, ctx) => {
  const t = api.getUnit(ctx.targetId);
  if (!t || !api.hostile(caster, t) || t.building || t.isHero) return;
  api.devour(caster, t);
  if (def.targetArt) api.emitEffect(def.targetArt, caster.x, caster.y, caster.id);
};

/**
 * The two models the Obsidian Statue WEARS while it replenishes — and it wears BOTH of them,
 * which is the part the field names hide.
 *
 * `Units\UndeadAbilityFunc.txt` writes the same four lines under both of the statue's rows:
 *
 *     [Arpl]  Casterart  = …\Undead\ReplenishHealth\ReplenishHealthCaster.mdl
 *             Casterattach  = origin
 *             Specialart = …\Undead\ReplenishHealth\ReplenishHealthCasterOverhead.mdl
 *             Specialattach = overhead
 *     [Arpm]  the same pair out of the ReplenishMana folder
 *
 * So `Specialart` here is NOT an effect thrown at the target (which is what it is on a Flame
 * Strike, and what the Moon Well's `Ambt` uses it for): both of these belong to the CASTER,
 * one at its feet and one over its head, and the ability's third art field — `Targetart` — is
 * the only one the unit being replenished ever sees. Neither used to be played at all, which
 * is why the statue healed with nothing on it while the glow appeared on the ally.
 *
 * Attached rather than followed. `origin` and `overhead` are the statue's own bones, so the
 * glow sits in the plinth and the swirl hangs at the height the model author put the socket —
 * a followed one-shot would have needed a height guessed from outside the model.
 *
 * `life` 0 = the clip's own length: all four models are a single **Birth** and nothing else
 * (`ReplenishHealthCaster`/`ReplenishManaCaster` 1.03 s, both `…CasterOverhead` 1.63 s — the
 * overheads also ship a decoy first clip called "nothing", which is why the renderer asks for
 * Birth by name). One pulse of the ability, one play of the art, gone when it finishes.
 */
/** Which bar each of the Obsidian Statue's replenishes fills — see `replenishPulse`. */
export const REPLENISH_BAR: Readonly<Record<string, "life" | "mana">> = { Arpl: "life", Arpm: "mana" };

/** The allies ONE pulse would restore, worst off first: inside `Area1` of the statue, admitted
 *  by `targs1`, and short of the bar this ability fills (a unit with no mana bar is never short
 *  of mana). The pulse and `replenishRefusal` both read this, so "is there anybody to restore"
 *  and "who is restored" cannot disagree. */
function replenishRecipients(api: SpellApi, caster: SimUnit, def: AbilityDef, lvl: AbilityDef["levelData"][number], bar: "life" | "mana"): SimUnit[] {
  const room = (t: SimUnit): number => (bar === "life" ? t.maxHp - t.hp : t.maxMana > 0 ? t.maxMana - t.mana : 0);
  return alliesInArea(api, caster, def, caster.x, caster.y, lvl.area || 700, { self: true })
    .filter((t) => room(t) > 0)
    .sort((a, b) => room(b) - room(a));
}

/**
 * Why a replenish may not go off right now — a `Units\CommandStrings.txt` [Errors] key — or
 * null when at least one ally in reach would be restored (or `code` is not a replenish).
 *
 * A pulse into nobody is refused rather than paid for, the same rule a Priest's Heal keeps on a
 * full-health target, and in the same words: `UnitHPmaxed` "Already at full health." for
 * Essence of Blight, `UnitManaMaxed` "Already at full mana." for Spirit Touch. It is the one
 * gate for every route in — the button, a trigger, a command off the wire and the AUTOCAST,
 * which asks it before firing so a statue left on autocast neither spends its pool on a field
 * of full bars nor passes over the one Banshee down on mana.
 */
export function replenishRefusal(api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number): string | null {
  const bar = REPLENISH_BAR[def.code];
  const lvl = def.levelData[Math.min(rank, def.levelData.length) - 1];
  if (!bar || !lvl) return null;
  if (replenishRecipients(api, caster, def, lvl, bar).length > 0) return null;
  return bar === "life" ? "UnitHPmaxed" : "UnitManaMaxed";
}

/** The heads one pulse is paid for: `DataE` "Maximum Units Charged To Caster", 5 on both rows. */
const replenishCharged = (lvl: AbilityDef["levelData"][number]): number => Math.max(1, Math.round(d(lvl, 4, 5)));

/**
 * What a pulse that reaches EVERYBODY it should would cost right now: `Cost1` for each ally
 * short of the bar, up to the heads it is charged for, and never more than the caster could
 * ever hold.
 *
 * The AUTOCAST waits for this much. OURS: no column says when the engine fires it, and a pool
 * run dry on "can I pay for one" stays dry for good. A statue regenerating past 2 mana spent it
 * at once, on the one ally furthest from full, so an army stood round a statue that pulsed every
 * few seconds and restored nobody but a Destroyer (whose own mana runs out faster than 3 a pulse
 * fills it). A press by hand still pays for as many as it can.
 */
export function replenishBill(api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number): number {
  const bar = REPLENISH_BAR[def.code];
  const lvl = def.levelData[Math.min(rank, def.levelData.length) - 1];
  if (!bar || !lvl) return 0;
  const heads = Math.min(replenishRecipients(api, caster, def, lvl, bar).length, replenishCharged(lvl));
  return Math.min(heads * lvl.cost, caster.maxMana);
}

function replenishCasterArt(api: SpellApi, caster: SimUnit, def: AbilityDef): void {
  if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id, 0, def.casterAttach);
  if (def.specialArt) api.emitEffect(def.specialArt, caster.x, caster.y, caster.id, 0, def.specialAttach);
}

/**
 * ONE PULSE of an Obsidian Statue's replenish — `Arpl` Essence of Blight into hit points,
 * `Arpm` Spirit Touch into mana. Both are the same engine ability pointed at a different bar,
 * so they are one function, and almost every number in it comes out of a column whose meaning
 * the plain `AbilityData.slk` header hides.
 *
 * `AbilityMetaData.slk` names the replenish family's columns itself — the rows whose
 * `useSpecific` lists `Arpb`, `Arpl`, `Arpm` — and resolved through `UI\WorldEditStrings.txt`
 * they read:
 *
 *     DataA  Hit Points Gained                  [Arpl] 10
 *     DataB  Mana Points Gained                 [Arpm] 3
 *     DataC  Minimum Life Required              0
 *     DataD  Minimum Mana Required              0
 *     DataE  Maximum Units Charged To Caster    5
 *     Cast   Maximum Units Affected             6      (NOT a casting time — see world.ts)
 *
 * Three things follow that the single-target reading got wrong:
 *
 *   • **It is an AREA ability with NO TARGET.** Both Ubertips say so in as many words —
 *     "Restores … to nearby friendly **units**" — and `UI\TriggerData.txt` files both orders
 *     (`replenishlife`, `replenishmana`) under `unitordernotarg`. `Area1` = 700 is the reach,
 *     measured from the STATUE (the unit the sentence is about); the row's `Rng1` = 250 is
 *     never read, because a no-target order has nothing to close on. Up to `Cast1` = 6 allies
 *     are replenished per pulse.
 *   • **Spirit Touch restores DataB.** Its own Ubertip quotes `<Arpm,DataB1>` = **3**, and
 *     DataA is empty on that row — read as DataA it fell through to a handler default of 10,
 *     better than three times the mana the game gives.
 *   • **The cost is PER UNIT.** `Cost1` = 2 is charged for each of up to `DataE` = 5 of them,
 *     so a full six-unit pulse costs ten mana and the sixth ally is free. The cast path has
 *     already paid once by the time a handler runs (`tickCast`), so this pays for the rest —
 *     and a statue that runs dry mid-pulse simply reaches fewer allies.
 *
 * WHO gets the six slots is the one thing no column states, so it is OURS: the worst-off first,
 * which is the same "worst off first" every other friendly autocast in the sim uses
 * (`SimWorld.replenishPick`, `autocastTarget`). An ally already full of whichever bar this is
 * takes no slot at all — and a pulse with NOBODY to take a slot is never cast, by hand or by
 * autocast (`replenishRefusal`).
 *
 * `targs1` = "ground,air,friend,self,organic,vuln,invu" does the rest of the filtering through
 * `api.admits`, and it has a quiet joke in it: `self` is listed, but the Obsidian Statue is
 * `UnitBalance` `type = Mechanical`, so `organic` refuses it — a statue can neither top itself
 * up nor mend the one standing beside it, and neither can a Meat Wagon be healed by one.
 */
function replenishPulse(api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number, bar: "life" | "mana"): void {
  const lvl = def.levelData[rank - 1];
  // DataA "Hit Points Gained" / DataB "Mana Points Gained" — one column each, and the other
  // is blank on that row, which is why reading the wrong one silently yields a default.
  const gain = bar === "life" ? d(lvl, 0, 10) : d(lvl, 1, 3);
  if (gain <= 0) return;
  const maxAffected = Math.max(1, Math.round(lvl.castTime) || 6);
  const maxCharged = replenishCharged(lvl);
  const picked = replenishRecipients(api, caster, def, lvl, bar);
  if (!picked.length) return;
  replenishCasterArt(api, caster, def);
  let charged = 1; // the cast itself already paid `Cost1` for the first ally
  for (const t of picked.slice(0, maxAffected)) {
    if (t !== picked[0] && charged < maxCharged) {
      if (caster.mana < lvl.cost) break; // nothing left to pay for another — the pulse ends here
      caster.mana -= lvl.cost;
      charged++;
    }
    if (bar === "life") api.spellHeal(t, gain);
    else t.mana = Math.min(t.maxMana, t.mana + gain);
    // `Targetart` is the ONLY one of the row's three models the replenished unit wears —
    // `…\Human\Heal\HealTarget.mdl` for Essence of Blight (the Priest's own glow, which is
    // why a statue's heal looks like a heal) and `…\ReplenishMana\SpiritTouchTarget.mdl`
    // for Spirit Touch, one Birth clip of 1.10 s. The other two are the caster's; see
    // `replenishCasterArt`.
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    mark(api, t, buffIdOf(def, rank), REPLENISH_MARK, caster.id);
  }
}

/** Sound the model a buff has just hung on `t`: the `SND` event of its Birth, heard on the unit.
 *  The cast-sound chain (mapViewer, drainFxCastFires) stops at the first model that sounds, so a
 *  spell whose Casterart AND buff each carry one has to ask for the second. Says nothing if the
 *  buff was not taken (a spell-immune unit). */
function soundWorn(api: SpellApi, t: SimUnit, def: AbilityDef, group: string): void {
  const worn = fx(def).art;
  if (worn && t.buffs.some((b) => b.group === group)) api.emitEffect(worn, t.x, t.y, t.id, 0, undefined, { soundOnly: true });
}

/** Slow's shape, shared by the Sorceress (`Aslo`) and 2.0.2's Orb of Slow (`Aosl`). */
const slow: Handler = (api, caster, def, rank, ctx) => {
  const t = api.getUnit(ctx.targetId);
  if (!t || !api.hostile(caster, t)) return;
  const lvl = def.levelData[rank - 1];
  api.applyBuff(t, { kind: "slow", group: "slow", timeLeft: dur(lvl, t) || 15, sourceId: caster.id, value: d(lvl, 0, 0.35), value2: d(lvl, 1, 0.35), ...fx(def) });
  // TWO sounds, one a model: `[Aslo] Casterart` SlowCaster.mdx carries `SNDXASLC`
  // (SorceressCastAttack1.wav), which the cast itself plays, and `[Bslo] Targetart`
  // slowtarget.mdx carries `SNDXASLO` (AnimLookups → "Slow" → SlowTarget.wav) on the first
  // frame of its Birth: the slow taking hold, heard on the unit.
  soundWorn(api, t, def, "slow");
};

/** Storm Bolt's shape, shared with the creeps' Hurl Boulder (see the `AHtb`/`ACtb` rows). */
const stormBolt: Handler = (api, caster, def, rank, ctx) => {
  const t = api.getUnit(ctx.targetId);
  if (!t) return;
  const lvl = def.levelData[rank - 1];
  // Storm Bolt's own 0-damage hit, just before the real one — "Storm Bolt and Firebolt also
  // send 0-damage hits that fire damage events" (Hive "Game & Editor — Facts Megathread", fact
  // 37, probed on Reforged 3.0.x). Measured on `AHtb` alone: Hurl Boulder shares this handler
  // under its own code, and nothing says it does the same.
  if (def.code === "AHtb") api.eventHit(t, caster.id);
  api.spellDamage(t, d(lvl, 0), caster.id);
  api.applyBuff(t, { kind: "stun", timeLeft: dur(lvl, t), sourceId: caster.id, ...fx(def) });
};

/** Thunder Clap's shape, shared with the creeps' Slam (see the `AHtc`/`ACtc` rows). */
const thunderClap: Handler = (api, caster, def, rank, ctx) => {
  const lvl = def.levelData[rank - 1];
  if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id);
  // The shockwave also scorches the ground under the caster: UberSplatData row THND
  // ("ThunderClap", ReplaceableTextures\Splats\ThunderClapUbersplat.blp).
  api.emitSplat("THND", caster.x, caster.y);
  // The row says who the clap reaches (issue #360): `[AHtc] targs1` "ground,neutral,organic"
  // spares a flyer, a building AND a mechanical unit, while the creeps' Slam (`[ACtc]`
  // "ground,neutral", no `organic`) may hit a Siege Engine but still never a building.
  const struck = api.unitsInArea(ctx.x, ctx.y, lvl.area).filter((t) => t !== caster && api.hostile(caster, t) && api.admits(def, t)
    && !t.invulnerable); // …nor the slow on one who drank a Potion of Invulnerability (tools/items-lab H 979)
  for (const t of struck.slice(0, MAX_AREA_TARGETS)) {
    api.spellDamage(t, d(lvl, 0), caster.id);
    // fx(def) → the slow buff BHtc's own Targetart, StasisTotemTarget.mdx worn
    // `overhead` (the amber swirl — the same rig as the blue stun one). UNDISPELLABLE: it
    // heads Liquipedia's Dispel roll-call of what no dispel removes (`survivesDispel`).
    api.applyBuff(t, { kind: "slow", timeLeft: dur(lvl, t), sourceId: caster.id, value: d(lvl, 2, 0.25), value2: d(lvl, 3, 0.25), undispellable: true, ...fx(def) });
  }
};

/** A unit TAKEN (Charm, the Scepter of Mastery) keeps the abilities it could use under its old
 *  owner (the developer's rule): a creep keeps all of them, since its rows ask for no research
 *  (AbilityDef.checkDep), and so does a player's unit whose owner had researched them all. A neutral
 *  RACIAL unit whose spells were never researched brings none: it follows its new owner's research.
 *  It then reads as a MERCENARY (SimUnit.mercenary) — its abilities are its own, whatever its
 *  new owner has researched. */
function keepAbilities(api: SpellApi, t: SimUnit): void {
  if (t.abilities.every((a) => api.unitMeets(t, a.id))) t.mercenary = true;
}

/** Charm and the Scepter of Mastery: the unit is the caster's from here on, with the abilities it
 *  could use before (keepAbilities). What it leaves behind — its orders, its camp — is
 *  `SimWorld.takeUnit`'s, which Control Magic and Possession come through as well. */
const takeControl: Handler = (api, caster, def, _rank, ctx) => {
  const t = api.getUnit(ctx.targetId);
  if (!t || api.popIllusion(t) || t.isHero) return;
  keepAbilities(api, t);
  api.changeOwner(t, caster.owner, caster.team);
  if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
};

/** Frost Armor's cast, shared by its two codes (`AUfu` autocast, `AUfa` plain) — see the
 *  handlers' own comment for the row's columns. */
const frostArmor: Handler = (api, caster, def, rank, ctx) => {
  const t = api.getUnit(ctx.targetId);
  if (!t || !api.ally(caster, t)) return;
  const lvl = def.levelData[rank - 1];
  api.applyBuff(t, { kind: "armor", group: FROST_ARMOR_GROUP, timeLeft: d(lvl, 0, 45), sourceId: caster.id, value: d(lvl, 1, 3), procAbility: def.id, procRank: rank, ...fx(def) });
};

export const SPELL_HANDLERS: Record<string, Handler> = {
  // Holy Light — heal a friendly living unit for dataA, or smite an enemy Undead unit for
  // HALF of it: "A holy light that can heal a friendly living unit for <AHhb,DataA1> or deal
  // half damage to an enemy Undead unit" (`Units\HumanAbilityStrings.txt [AHhb]` Ubertip) —
  // rank 1 heals 200 and deals 100 (issue #351). Instant; nothing flies.
  AHhb: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    if (api.ally(caster, t) && !api.undead(t)) api.spellHeal(t, d(lvl, 0));
    else if (api.hostile(caster, t) && api.undead(t)) api.spellDamage(t, d(lvl, 0) * POLARITY_DAMAGE_SHARE, caster.id);
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
  },

  // Death Coil — the inverse: heal a friendly Undead unit for dataA, or harm an enemy living
  // unit for HALF of it — "heal a friendly Undead unit for <AUdc,DataA1> hit points, or deal
  // half damage to an enemy living unit" (`Units\UndeadAbilityStrings.txt [AUdc]` Ubertip):
  // 200 healed, 100 dealt at rank 1 (issue #351).
  //
  // Its art is the standing trap of docs/spell-fx.md in miniature: `[AUdc]` names NO
  // Targetart at all (UndeadAbilityFunc.txt: Missileart, Specialart, and nothing else), so
  // the reach for `targetArt` drew nothing and the coil landed in silence. What the unit hit
  // wears is the row's SPECIALART — `Abilities\Spells\Undead\DeathCoil\DeathCoilSpecialArt.mdl`,
  // the green skull-burst — on the healed and the harmed alike, played on its Stand (the
  // model is a one-clip burst) and reaped when the clip ends; and the WAV beside it,
  // `DeathCoilSpecialArt1.wav`, sounds at the target, which is where the game puts it.
  AUdc: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    if (api.ally(caster, t) && api.undead(t)) api.spellHeal(t, d(lvl, 0));
    else if (api.hostile(caster, t) && !api.undead(t)) api.spellDamage(t, d(lvl, 0) * POLARITY_DAMAGE_SHARE, caster.id);
    const art = def.specialArt || def.targetArt;
    if (art) api.emitEffect(art, t.x, t.y, t.id, 0, def.specialAttach, { sound: true, anim: "stand" });
  },

  // Storm Bolt — throw a hammer: dataA damage + stun for dur/herodur.
  AHtb: stormBolt,
  // HURL BOULDER — the Rock Golem's and Granite Golem's `ACtb`, which `AbilityData.slk` files
  // as "Thunder Bolt (Creep)" under its OWN code rather than as an alias of `AHtb`: the same
  // shape (`Ctb1` DataA damage 100, Dur1 2 s, Rng1 800, `BPSE` stun) thrown as a
  // RockBoltMissile. Left unhandled, the golems that every creeping guide warns about ("it'll
  // cast Hurl Boulder, which damages and stuns the target" — warcraft3.info 176) threw
  // nothing at all.
  ACtb: stormBolt,

  // Thunder Clap — slam the ground: dataA damage + slow (move dataC, attack dataD)
  // to enemy ground units within `area`.
  AHtc: thunderClap,
  // SLAM — `ACtc` "Thunder Clap (Creep)", the Granite Golem's, the Magnataur Destroyer's and
  // (as `ACt2`) the Thunder Lizard's, again a code of its own with the Clap's columns:
  // `Ctc1..4` = 70 damage, 0.25/0.25 slow over Area1 250 for Dur1 4 s, `BCtc` the buff.
  ACtc: thunderClap,

  // Divine Shield — self-invulnerability for the duration.
  AHds: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    api.applyBuff(caster, { kind: "invuln", timeLeft: lvl.duration || lvl.heroDuration, sourceId: caster.id, ...fx(def) });
  },

  // Avatar (MK ultimate) — become a giant: +armour, +hit points, +damage and spell immunity.
  //
  // …and a giant is a different BODY. `[AHav]` names no Animnames and no form to morph into:
  // the stone giant is the other half of the caster's own model, authored with the word
  // "Alternate" — HeroMountainKing.mdx carries "Alternate Stand - 1..4", "Alternate Walk",
  // "Alternate Attack -1/-2", "Alternate Death", "Attack Slam Alternate" and the one
  // transition "Morph Alternate", and its bust "Portrait Alternate" / "Portrait Talk
  // Alternate". So the caster wears that half for as long as the buff holds — the same flag
  // a rooted Ancient wears (SimUnit.altModel), keyed on the buff rather than on the hero, so
  // any unit given Avatar takes its own model's alternate set, and one without one simply
  // keeps its clips (applyAnimProps' fallback).
  //
  // The numbers are the row's, and its own Ubertip names all four: "<AHav,DataA1> bonus armor,
  // <AHav,DataB1> bonus hit points, <AHav,DataC1> bonus damage and spell immunity" — 5, 500
  // and 20 at every rank, for Dur1 = 60 s (Units\AbilityData.slk, HumanAbilityStrings). The
  // hit points ride `maxHp`, the ceiling move that keeps the bar's PROPORTION (recomputeStats),
  // which is how Metamorphosis' identical 500 lands too.
  // No dispel takes either this or Bladestorm off, though both are spell immunity on a clock like the
  // Anti-magic Potion's, which one does ("Resistant Skin and Spell Immunity", 2:57 against 3:14).
  AHav: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    const t = lvl.heroDuration || lvl.duration || 60;
    api.applyBuff(caster, { kind: "armor", group: "avatar", timeLeft: t, sourceId: caster.id, value: d(lvl, 0, 5), undispellable: true, ...fx(def) });
    api.applyBuff(caster, { kind: "maxHp", group: "avatar", timeLeft: t, sourceId: caster.id, value: d(lvl, 1, 500), undispellable: true });
    api.applyBuff(caster, { kind: "damage", group: "avatar", timeLeft: t, sourceId: caster.id, value: d(lvl, 2, 20), undispellable: true });
    api.applyBuff(caster, { kind: "magicImmune", group: "avatar", timeLeft: t, sourceId: caster.id, undispellable: true });
    api.wearAvatar(caster);
  },

  // Resurrection (Paladin ultimate) — raise up to dataA dead friendly units near
  // the caster back to life from their corpses.
  AHre: (api, caster, def, rank, ctx) => {
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id);
    // Bare options: what comes back is the unit ITSELF, whole and permanent. And only YOUR
    // dead — `targs1 = air,ground,dead,friend`, which the shared claim now enforces (it did
    // not before, so a Paladin stood up whatever the enemy had lost nearby and kept it).
    raiseCorpses(api, caster, def, rank, ctx.x, ctx.y);
  },

  // Summon Water Elemental — spawn the summoned unit (unitid) beside the caster
  // for the duration; it expires (and dies) automatically.
  AHwe: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    if (!lvl.summon) return;
    summonMany(api, caster, def, lvl.summon, caster.x, caster.y, summonedCount(lvl), summonLife(lvl));
  },

  // Blizzard — channelled: DataA waves of DataB damage in `area`, a second apart
  // (registered as a repeating field; see tickSpellFields / waveSchedule).
  //
  // Blizzard ships no effect-art field in the data — use the known shard model.
  // (It ships no SOUND field either: MPQ HumanAbilityFunc.txt [AHbz] has an EMPTY
  // Casterart and no Target/Special art at all, and BlizzardTarget.mdx carries no
  // SND event objects. So neither of our sound paths — ability-art folder scan,
  // model SND events — could find anything, and Blizzard played silent. Its WAVs
  // sit unclaimed in the ability's own folder next to the shard model:
  // BlizzardTarget1/2/3.wav (the 3s shard fall, one per wave) and BlizzardLoop1.wav
  // (the 4s wind bed, looped for the channel — started by the renderer off
  // activeSpellFields). `waveSound` cues the former from the art's folder.
  AHbz: (api, caster, def, rank, ctx) => waveField(api, caster, def, rank, ctx, 30),

  // Rain of Fire (Pit Lord) — Blizzard's twin (same engine ability, same six data
  // columns), but each wave also leaves a burn: DataE damage per second for the
  // ability's Duration (MPQ NeutralAbilityStrings [ANrf]: "Each wave deals <DataB>
  // initial damage and <DataE> damage per second for <Dur> seconds. Lasts for <DataA>
  // waves."). Blizzard's DataE is 0, so the same code path leaves no burn there.
  ANrf: (api, caster, def, rank, ctx) => waveField(api, caster, def, rank, ctx, 25),

  // Heal (Priest) — restore dataA HP to a friendly living, non-mechanical unit.
  Ahea: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.ally(caster, t) || t.mechanical) return;
    api.spellHeal(t, d(def.levelData[rank - 1], 0, 25));
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    mark(api, t, buffIdOf(def, rank), HEAL_MARK, caster.id);
  },

  // Essence of Blight (`Arpl`) — "Restores <Arpl,DataA1> hit points to nearby friendly units."
  // (UndeadAbilityStrings.) An AREA pulse aimed THROUGH a unit, not at one: see
  // `replenishPulse`, which both of the statue's autocasts are.
  //
  // In HEAL_SPELLS, so the game's own rule applies to the unit it is AIMED at: a heal that
  // would restore nothing is REFUSED rather than wasted, which is what stops an autocasting
  // statue emptying its mana into an undamaged Ghoul.
  Arpl: (api, caster, def, rank) => replenishPulse(api, caster, def, rank, "life"),

  // Spirit Touch (`Arpm`) — "Restores <Arpm,DataB1> mana to nearby friendly units." The same
  // row shape pointed at the other bar, and the reason an undead player builds two statues:
  // the abilities are separate autocasts on one mana pool, so one doing both does neither
  // well. Note the Ubertip quotes **DataB**, not DataA — see `replenishPulse`.
  Arpm: (api, caster, def, rank) => replenishPulse(api, caster, def, rank, "mana"),

  // Inner Fire — buff a friendly unit: +armour (dataB) and +damage (dataA as a
  // fraction of base is complex; apply a flat bonus scaled by the caster's data).
  Ainf: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.ally(caster, t)) return;
    const lvl = def.levelData[rank - 1];
    api.applyBuff(t, { kind: "armor", group: "innerfire", timeLeft: dur(lvl, t) || 30, sourceId: caster.id, value: d(lvl, 1, 5), ...fx(def) });
    api.applyBuff(t, { kind: "damage", group: "innerfire", timeLeft: dur(lvl, t) || 30, sourceId: caster.id, value: Math.max(1, Math.round((t.baseDamage || 10) * (d(lvl, 0, 0.1) || 0.1))) });
  },

  // Invisibility (`Aivs`, the Sorceress's third spell) — the plainest member of the family,
  // and the one that shows what an invisibility IS once Wind Walk's extras are taken away.
  // Its whole row is a duration and a buff: `targs1` = "air,ground,organic,friend,nonsapper,
  // neutral" (a friendly ORGANIC unit — never a building, never a machine), Rng1 = 300,
  // Cost1 = 50, Dur1/HeroDur1 = 120, BuffID1 = `Binv` — the same `Binv` the Potion wears,
  // which is the data saying outright that the two are one effect bought two ways.
  //
  // Every Data column it has reads 0, so it carries no Backstab Damage (`[AOwk]` DataC is
  // Wind Walk's alone) and states no transition — DataA1 = 0, which is the case
  // `invisTransition` exists for: the fade still comes on over the engine's reaction delay, so the
  // Sorceress cannot make a unit untargetable on the frame she is told to. Everything after
  // that is the shared `invisible` buff: undetected units cannot be seen or aggroed, and the
  // fade breaks the moment its holder attacks, uses an ability or casts (breakInvisibility).
  Aivs: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.ally(caster, t) || !api.admits(def, t)) return;
    const lvl = def.levelData[rank - 1];
    // `[Binv]` carries a Buffart (the status icon) and nothing else, so the buff wears no
    // model; the ability's own `Targetart` — InvisibilityTarget.mdl on the `chest` — is the
    // one-shot flash of the cast, and belongs in emitEffect like every other Targetart.
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    api.applyBuff(t, { kind: "invisible", group: "invis", timeLeft: dur(lvl, t) || 120, sourceId: caster.id, delay: invisTransition(d(lvl, 0, 0)), ...fx(def) });
  },

  // Slow — cripple an enemy: slow its movement (dataA) and attack (dataB).
  Aslo: slow,
  // …and 2.0.2's Orb of Slow (`AIno`, code `Aosl` — src/patches/), the Effect Ability its `AIsb`
  // wrapper casts on a hit. Its own code, the Sorceress's row shape: DataA 0.55 movement, DataB
  // 0.25 attack, Dur 10 / HeroDur 5.
  Aosl: slow,

  // Dispel Magic — clear timed buffs from every unit in the area; summoned units
  // additionally take dataB damage (which usually destroys them).
  Adis: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    if (def.targetArt) api.emitEffect(def.targetArt, ctx.x, ctx.y, 0);
    api.dispelTrees(def, ctx.x, ctx.y, lvl.area);
    for (const t of api.unitsInArea(ctx.x, ctx.y, lvl.area)) {
      api.dispel(t);
      if (t.isSummon && api.hostile(caster, t)) api.spellDamage(t, d(lvl, 1, 200), caster.id); // never one's own (tools/items-lab L)
    }
  },

  // Bloodlust (Shaman) — buff a friendly unit: +attack speed (dataA) and +move
  // speed (dataB). haste buff: value = move fraction, value2 = attack fraction. dataC (`Blo3`)
  // is how much bigger the unit is drawn: 0.3 on all three stock rows, and on Frenzy's.
  Ablo: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.ally(caster, t)) return;
    const lvl = def.levelData[rank - 1];
    api.applyBuff(t, { kind: "haste", group: "bloodlust", grow: d(lvl, 2, 0.3), timeLeft: dur(lvl, t) || 60, sourceId: caster.id, value: d(lvl, 1, 0.25), value2: d(lvl, 0, 0.4), ...fx(def) });
  },

  // Purge (Shaman) — strip ALL buffs from the target; an enemy is then slowed to a
  // crawl for the row's duration (movement only), and a summoned unit takes DataC damage.
  Aprg: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    api.dispel(t); // remove every timed buff (good AND bad)
    // The art is `[Aprg] Specialart = …\Orc\Purge\PurgeBuffTarget.mdl` (Specialattach origin),
    // the same model `[Bprg]` wears for the slow. A slowed enemy shows it through the BUFF; every
    // other target gets no buff, so it is played on them once here — an ally being cleansed, and
    // a SUMMON, which is destroyed outright and so used to vanish with nothing on it at all.
    // Played where the target STOOD for a summon (its body is gone by the next frame), riding the
    // unit otherwise. No `sound`: the model's SNDxAPRG is already the cast's (castFires chain).
    const flash = (onUnit: boolean) => {
      if (def.specialArt) api.emitEffect(def.specialArt, t.x, t.y, onUnit ? t.id : 0, undefined, def.specialAttach);
    };
    if (api.hostile(caster, t)) {
      // `Prg3` "Summoned Unit Damage" — 400 (`ACpu` 200), the Ubertip's "Deals <Aprg,DataC1>
      // damage to summoned units". It is a NUMBER: this used to be a flat 100000, which
      // erased an Infernal that 400 leaves standing. A summon that survives is slowed like
      // anything else; one that does not gets the flash where it stood.
      if (t.isSummon) {
        api.spellDamage(t, d(lvl, 2, 400), caster.id);
        if (t.hp <= 0) { flash(false); return; }
      }
      // The slow lasts `Dur1` (15; `HeroDur1` 5 on a hero or a resistant body) — "Purged units
      // will slowly regain their movement speed over <Aprg,Dur1> seconds", in `Prg1` "Movement
      // Update Frequency" steps (world.ts `regained`). Before the first of them the target is HELD
      // for `Prg4`/`Prg5` "Unit/Hero Pause Duration": 3 s and 1 on the Shaman's upgraded row
      // (`Apg2`) and the Orb of Lightning's, 0 on the creeps' and on RoC's — so a 400-speed
      // Hippogryph stands for 3 s and then walks at 150, 160, 240 and 320 for three each
      // ("Everything about Movement Speed", 7:41). No attack slow (`Prg2` is 0).
      // The model ships the ensnare family's three SIZED sets ("Birth"/"… Medium"/"… Large"),
      // so the body's size rides on the buff exactly as a net's does (netFx, BuffFx.anim).
      const art = fx(def);
      const anim = api.bodySize(t);
      api.applyBuff(t, { kind: "slow", group: "purge", timeLeft: dur(lvl, t), sourceId: caster.id, value: 1, value2: 0, regain: Math.max(1, d(lvl, 0, 5)), hold: d(lvl, resistsLikeHero(t) ? 4 : 3, 0), ...art, fx: art.fx.map((f) => ({ ...f, anim })) });
    } else flash(true);
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
  },

  /**
   * Ensnare (Raider) — bind an enemy to the ground: it cannot move (root pins movement
   * to 1.0) for the duration (hero units get the shorter herodur). It can still attack.
   * A FLYER is pulled down as Web pulls it — "Air units that are ensnared can be attacked as
   * though they were land units" ([Aens] Ubertip) — which recomputeStats reads off the
   * `ensnare` group on a flying unit (SimUnit.webbed, SimWorld.netAltitude).
   *
   * THE NET IS THE ONE SPELL WHOSE ART IS PICKED PER TARGET, twice over, and both halves are
   * in the data rather than here:
   *
   *  · WHICH MODEL — `[Aens] buffid1 = Bena,Beng`, an AIR row and a GROUND row wearing
   *    `ensnare_AirTarget.mdx` (attached `chest,mount`) and `ensnareTarget.mdx`. `netFx`
   *    asks the target which it is in. Note the air row is listed FIRST, so the ordinary
   *    "buffs[0]" reading dressed every ensnared Footman in the flyer's net.
   *  · WHICH CLIPS — both models ship Birth/Stand/Death three times over, plain, "Medium"
   *    and "Large", for the size of the body caught in them (see BuffFx.anim / `bodySize`).
   *
   * The MISSILE needs nothing here: `[Aens] Missileart` is `EnsnareMissile.mdl` at
   * `Missilespeed` 1500, so `resolveCast` throws it like any other unit-target spell with a
   * missile and the effect below lands on impact.
   */
  Aens: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.hostile(caster, t)) return;
    const lvl = def.levelData[rank - 1];
    api.applyBuff(t, { kind: "root", group: "ensnare", timeLeft: dur(lvl, t) || 12, sourceId: caster.id, value: 1, ...netFx(api, def, lvl, t) });
  },

  /**
   * Web (`Aweb`, the Crypt Fiend) — Ensnare aimed upward.
   *
   * The two are ONE ability in the data: AbilityMetaData.slk declares the `Ens1..Ens3` field
   * group `useSpecific = "Aens,ACen,Aweb,ACwb,AIwb"`, so a Web's Data columns are an
   * Ensnare's columns, and the numbers agree too (both `DataA` 0.6, `DataB` 200). What is not
   * shared is `targs1`: Ensnare takes `ground,air,enemy,neutral` and Web takes
   * **`air,enemy,neutral`** — it is the half of Ensnare that only ever points at a flyer.
   *
   * Which is why it does the one thing Ensnare's handler does not have to: the target is
   * pulled DOWN. `group: "web"` is what says so — recomputeStats reads it back and drops the
   * unit's `flyHeight` to the floor and its target class from `air` to `ground`, so melee
   * units can reach a webbed Gargoyle for as long as it holds. The root itself is the same
   * full pin Ensnare applies (value 1: it cannot move, it can still shoot), and the duration
   * is the same `dur()` — 12 seconds, 7 on a hero or anything with Resistant Skin.
   *
   * The button is gated by `[Aweb] Requires=Ruwb` (the Crypt's Web upgrade) through the
   * ordinary tech check, so nothing here has to know the research exists.
   */
  Aweb: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.hostile(caster, t)) return;
    const lvl = def.levelData[rank - 1];
    // …and the same pair of buff rows Ensnare has (`[Aweb] buffid1 = Bwea,Bweb`, the air and
    // ground twins), read the same way: a flyer wears the AIR one for as long as it is held, down
    // on the ground as it is (tools/abilities-lab B 423, B 587, K 1992).
    api.applyBuff(t, { kind: "root", group: "web", timeLeft: dur(lvl, t) || 12, sourceId: caster.id, value: 1, ...netFx(api, def, lvl, t) });
  },

  // Lightning Shield (Shaman) — a shield of electricity around the TARGET: the target is
  // unharmed, but every unit around it takes dataA dps (area = radius). Cast it on an enemy
  // (hurts them + their neighbours) or an expendable own unit. See tickLightningShields.
  Alsh: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    api.applyBuff(t, { kind: "shield", group: "lightningshield", timeLeft: dur(lvl, t) || 20, sourceId: caster.id, value: d(lvl, 0, 20), value2: lvl.area || 160, ...fx(def) });
  },

  // Spirit Link (Spirit Walker) — link up to dataB friendly organic units within the area
  // into a group; dataA of any hit taken by a member is spread across the whole group. Sets
  // the shared link state on each member (world.spiritLinkSplit does the distribution).
  Aspl: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const cap = Math.max(2, Math.round(d(lvl, 1, 4)));
    const share = d(lvl, 0, 0.5);
    const anchor = api.getUnit(ctx.targetId) ?? caster;
    const group = api
      .unitsInArea(anchor.x, anchor.y, lvl.area || 500)
      .filter((t) => api.ally(caster, t) && !t.building && !t.isSummon && api.admits(def, t) && !immuneToBuff(caster, t, def.code))
      // The unit it was aimed at first and the Spirit Walker himself LAST: with four others in reach he
      // stays out of it (tools/abilities-lab K 1951), and the row's `organic` leaves the machines out (A 150).
      .sort((a, b) => Number(b === anchor) - Number(a === anchor) || Number(a === caster) - Number(b === caster))
      .slice(0, cap);
    if (group.length < 2) return;
    const ids = group.map((u) => u.id);
    for (const u of group) {
      const time = dur(lvl, u) || 75;
      api.linkSpirits(u, ids, time, share);
      if (def.targetArt) api.emitEffect(def.targetArt, u.x, u.y, u.id);
      // …and WEARS it for as long as it holds: `[Bspl] Targetart = SpiritLinkTarget.mdl`,
      // `Targetattach = chest` (OrcAbilityFunc.txt) — the buff's own model, which fx() reads
      // off the ability's buff row and the renderer plays Birth → Stand → Death on, the Death
      // when the link runs out. A `mark`: the sharing itself is `linkSpirits`' state.
      // The buff is ALSO the link: take it off (a dispel) and the member is out (SPIRIT_LINK_GROUP).
      api.applyBuff(u, { kind: "mark", group: "spiritlink", timeLeft: time, sourceId: caster.id, ...fx(def) });
    }
    // The link made visible at the CAST: an SPLK bolt from each member to the next, closing the
    // ring, played ONCE — `life` 0 is the LightningData row's own fade (SPLK `Duration` 2) —
    // and gone. The original does not hold the chains for the link's 75 seconds; what stays is
    // each member's SpiritLinkTarget above.
    const links = group.length > 2 ? group.length : 1; // a pair needs one bolt, not two on top of each other
    for (let i = 0; i < links; i++) {
      api.emitLightning(bolts(def)[0], group[i], group[(i + 1) % group.length], 0, undefined, undefined, true);
    }
  },

  // Ancestral Spirit (Spirit Walker) — raise ONE fallen non-hero Tauren from its corpse at
  // the point, back at full strength (dataA = HP fraction restored ≈ 1). Shape B with a max
  // of one, and its `targs1 = ground,player,dead` is the tightest allegiance in the family:
  // `player` means the caster's OWN dead, not an ally's.
  Aast: (api, caster, def, _rank, ctx) => {
    api.raiseClaimed(api.claimCorpses(caster, def, ctx.x, ctx.y, corpseReach(def.code, lv(def, 1)), 1), caster.owner, caster.team);
    if (def.targetArt) api.emitEffect(def.targetArt, ctx.x, ctx.y, 0);
  },

  // Corporeal/Ethereal Form (Spirit Walker) — a self toggle between its two forms (both carry
  // this one ability). morphUnit swaps the type (weapons + abilities), and the ethereal form
  // (no weapon) becomes immune to physical / unable to attack / +magic damage.
  Acpf: (api, caster) => api.toggleSpiritForm(caster),

  // === Creep & neutral casters ===
  //
  // Every Data index below is named by the game itself: AbilityMetaData.slk's `useSpecific`
  // rows point at WorldEditStrings.txt, which spells out what each column of each of these
  // abilities means ("WESTRING_AEVAL_CRI1 = Movement Speed Reduction (%)"). Nothing here is
  // inferred from watching the ability — see docs and the ability-data-column-names memory.

  // Roar — the caster bellows and every FRIENDLY unit within `area` hits harder for the
  // duration. dataA "Damage Increase (%)", dataB "Defense Increase", dataC "Life
  // Regeneration Rate". The stock Roar carries only dataA (0.25), so the armour and regen
  // halves are applied only when a row actually sets them — a custom map may.
  Aroa: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id);
    for (const t of alliesInArea(api, caster, def, caster.x, caster.y, lvl.area || 500, { self: true })) {
      if (!t.weapon) continue; // nothing to add it to, and the client lays no Roar on it (tools/items-lab B)
      const time = dur(lvl, t) || 45;
      api.applyBuff(t, { kind: "damagePct", group: "roar", timeLeft: time, sourceId: caster.id, value: d(lvl, 0, 0.25), ...fx(def) });
      const armor = d(lvl, 1, 0);
      if (armor) api.applyBuff(t, { kind: "armor", group: "roar", timeLeft: time, sourceId: caster.id, value: armor });
      const regen = d(lvl, 2, 0);
      if (regen) api.applyBuff(t, { kind: "hpRegen", group: "roar", timeLeft: time, sourceId: caster.id, value: regen });
    }
  },

  // Battle Roar — NOT Roar, though it reads like its twin: the row has a code of its own
  // (`[ANbr] code = ANbr`) and one data column, `Nbr1`, whose rows are 10/20/30 where Roar's
  // `Roa1` is 0.25. It is a FLAT bonus — the game's own Ubertip, "Gives nearby friendly units
  // <ANbr,DataA1> bonus attack damage" — so it is the `damage` kind, never `damagePct`. With no
  // handler the button spent its mana and did nothing, for the caster and everyone else (Test
  // of Balance's seven Battle Roars, whose map sets Nbr1 to 100..1000). The targets are the
  // row's own (`air,ground,friend,self`), and the area its `Area1` (650).
  ANbr: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id);
    const bonus = d(lvl, 0, 10);
    for (const t of alliesInArea(api, caster, def, caster.x, caster.y, lvl.area || 650, { self: true })) {
      api.applyBuff(t, { kind: "damage", group: "battleroar", timeLeft: dur(lvl, t) || 10, sourceId: caster.id, value: bonus, ...fx(def) });
    }
  },

  // Fire Bolt — the creeps' Storm Bolt: a missile that deals dataA "Damage" and stuns for
  // the row's duration. Same shape as AHtb, and like it the missile is the caller's
  // business (world.ts spawns it off def.missileArt) — the handler is the impact.
  ANfb: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    // Firebolt's real hit sits between two 0-damage ones that fire the damage events too —
    // "(0, 100, 0)" (Hive "Game & Editor — Facts Megathread", fact 37, probed on Reforged 3.0.x).
    api.eventHit(t, caster.id);
    api.spellDamage(t, d(lvl, 0, 100), caster.id);
    api.eventHit(t, caster.id);
    api.applyBuff(t, { kind: "stun", group: "firebolt", timeLeft: dur(lvl, t) || 2, sourceId: caster.id, ...fx(def), buffId: STUN_BUFF });
  },

  // Finger of Death — one enormous hit, no stun and no duration. dataC is the "Damage"
  // (500); dataA and dataB are "Graphic Delay" and "Graphic Duration", i.e. presentation,
  // which is why the damage is NOT read from dataA the way most nukes are.
  ANfd: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    api.spellDamage(t, d(lvl, 2, 500), caster.id);
    // …and dataA/dataB, the presentation pair, are exactly the AFOD bolt's timing: it
    // strikes 0.25s after the cast and burns for 1s.
    api.emitLightning(bolts(def)[0], caster, t, d(lvl, 1, 1), d(lvl, 0, 0.25));
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
  },

  // Heal (creep) — the neutral casters' version of the Priest's Heal, dataA "Hit Points
  // Gained". Shares Ahea's rules: allies only, and never a mechanical unit.
  Anhe: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.ally(caster, t) || t.mechanical) return;
    api.spellHeal(t, d(def.levelData[rank - 1], 0, 15));
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    mark(api, t, buffIdOf(def, rank) || "Bhea", HEAL_MARK, caster.id);
  },

  // Rejuvenation — dataA "Hit Points Gained" and dataB "Mana Points Gained", both restored
  // ACROSS the duration rather than at once (the Druid of the Claw's 400 over 12s). Same
  // total-over-duration shape as the regeneration items, and the mana half is likewise a
  // timed manaRegen bonus.
  Arej: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.ally(caster, t)) return;
    const lvl = def.levelData[rank - 1];
    const time = dur(lvl, t) || 12;
    const hp = d(lvl, 0, 400);
    const mana = d(lvl, 1, 0);
    if (hp > 0) api.applyBuff(t, { kind: "hot", group: "rejuv", timeLeft: time, sourceId: caster.id, value: hp / time, ...fx(def) });
    if (mana > 0) api.applyBuff(t, { kind: "manaRegen", group: "rejuv", timeLeft: time, sourceId: caster.id, value: mana / time });
  },

  // Cripple — dataA "Movement Speed Reduction (%)", dataB "Attack Speed Reduction (%)",
  // dataC "Damage Reduction". The third is what separates it from a plain Slow: the target
  // also hits for less, so it rides a NEGATIVE damagePct buff.
  Acri: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.hostile(caster, t)) return;
    const lvl = def.levelData[rank - 1];
    const time = dur(lvl, t) || 60;
    api.applyBuff(t, { kind: "slow", group: "cripple", timeLeft: time, sourceId: caster.id, value: d(lvl, 0, 0.75), value2: d(lvl, 1, 0.5), ...fx(def) });
    const cut = d(lvl, 2, 0.5);
    if (cut) api.applyBuff(t, { kind: "damagePct", group: "cripple", timeLeft: time, sourceId: caster.id, value: -cut });
  },

  // Faerie Fire — dataA "Defense Reduction" (4), as a negative armour buff. (Its other
  // column, dataB, is "Always Autocast" — a flag about the button, not an effect.)
  //
  // "…and gives vision of that unit" ([Afae] Ubertip): the caster's side sees the ground round the
  // burning unit, out to 700. Measured on footage of the original (2026-12-31, a Headhunter burning
  // in an orc base on Lost Temple, by day): each frame laid over the same ground in ours and divided
  // by it, the light is full to 600, HALF at 700 and gone at 850, alike on every side. That is not
  // its wearer's own sight (`[ohun]` 1400 by day). 700 is the row's own `Rng1`, and no other column
  // or constant names a radius; the Wand of Shadowsight is read the same way (`Ashs`).
  Afae: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.hostile(caster, t)) return;
    const lvl = def.levelData[rank - 1];
    api.applyBuff(t, { kind: "armor", group: FAERIE_FIRE_GROUP, timeLeft: dur(lvl, t) || 90, sourceId: caster.id, value: -d(lvl, 0, 4), sight: lvl.castRange || 700, ...fx(def) });
  },

  // Unholy Frenzy — dataA "Attack Speed Bonus (%)" and dataB "Damage per Second", the
  // bargain the spell IS: the target swings faster and bleeds for it. Cast on allies in
  // WC3 (a Necromancer frenzies his own front line), so allegiance is not restricted here.
  Auhf: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    const time = dur(lvl, t) || 45;
    api.applyBuff(t, { kind: "haste", group: "unholyfrenzy", timeLeft: time, sourceId: caster.id, value: 0, value2: d(lvl, 0, 0.75), ...fx(def) });
    api.applyBuff(t, { kind: "dot", group: "unholyfrenzy", timeLeft: time, sourceId: caster.id, value: d(lvl, 1, 4) });
  },

  // Abolish Magic (Dryad) — Dispel Magic aimed at ONE unit instead of an area: strip its
  // timed buffs, and a summon takes dataB "Summoned Unit Damage" (300), which is enough to
  // end most of them. dataA is "Mana Loss", 0 on every stock row but honoured if a map sets
  // it. Its allegiance is deliberately unrestricted — the same cast frees a slowed ally and
  // strips an enemy's Bloodlust, which is exactly why `targs1` names neither `friend` nor
  // `enemy`. (Not a POISONED one: poison is undispellable — `survivesDispel`.)
  // Cannibalize (Ghoul, Abomination) — eat the corpse underfoot and regenerate off it. dataA
  // is "Hit Points per Second" (16 Ghoul, 25 Abomination) for the row's `Dur1` (20s).
  //
  // A CHANNEL (see CHANNELED in world.ts): the buff is the meal, and the world strips it the
  // tick the channel breaks. It is also `untilHealed` — a full Ghoul has nothing left to eat
  // for, and the channel ends with the buff.
  //
  // dataB is "Max Hit Points" (800) and is deliberately unused: at the stock rates the most a
  // meal is worth is 320 / 500, so the cap cannot bind, and inventing a meaning for a number
  // that never takes effect would be guessing. A custom map that raises the rate would need
  // it, and that is the point at which to work out what it actually caps.
  //
  // The body is RESERVED rather than spent (`eat`): it lies there while the Ghoul eats and is
  // gone when the meal ends (SimWorld.tickCorpses).
  //
  // The press is refused with no body in reach (corpseRefusal, sim/corpses.ts), so this claim
  // only comes up empty if the body went in the wind-up; the channel then ends at once.
  Acan: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    if (!api.claimCorpses(caster, def, ctx.x || caster.x, ctx.y || caster.y, corpseReach(def.code, lvl), 1, { ...corpseNeed(def.code), eat: true }).length) return;
    api.applyBuff(caster, {
      kind: "hot", group: CANNIBALIZE_GROUP, timeLeft: dur(lvl, caster) || 20,
      sourceId: caster.id, value: d(lvl, 0, 16), untilHealed: true, ...fx(def),
    });
  },

  Aadm: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    // "Dispels positive buffs from enemy units, and negative buffs from friendly units" — its tooltip,
    // and it means it: a Dryad's Abolish Magic leaves an ENEMY asleep ("Everything about Sleep", 7:28).
    // Of the whole family only this one picks sides; Dispel Magic, Purge and Devour Magic take all.
    api.dispel(t, api.hostile(caster, t) ? "positive" : "negative");
    if (t.isSummon) api.spellDamage(t, d(lvl, 1, 300), caster.id);
    const manaLoss = d(lvl, 0, 0);
    if (manaLoss > 0) t.mana = Math.max(0, t.mana - manaLoss);
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
  },

  // Kaboom! (Goblin Sapper) — he walks up to the target and detonates himself. The blast is
  // two concentric rings, and the columns say so: dataA "Full Damage Radius" (100) and dataB
  // "Full Damage Amount" (250), then dataC "Partial Damage Radius" (250) and dataD "Partial
  // Damage Amount" (100). Those four are shared with the other death-blast abilities
  // (AbilityMetaData rows Dda1..Dda4, useSpecific = Adda,Amnx,Amnz,Asds,Auco).
  //
  // Everything in range that `targs1` names is hit, friend and foe alike: it is `ground,
  // structure,debris,tree,ward` with no allegiance flag at all, and a sapper pack really does
  // kill its own escort if it detonates among them — but never a flyer.
  //
  // …and a BUILDING takes dataE times as much: dataE is "Building Damage Factor"
  // (AbilityMetaData Sds1, data=5), and `[Asds]` DataE1 is **3** in all four data sets —
  // the row reads `…,100,250,250,100,3,…`, so the 100 that once read as this column is DataD.
  // Liquipedia says the same in words ("3 times as much damage against buildings"), so a
  // Sapper's blast is 750 full / 300 partial on a structure (issue #355). The Clockwerk
  // Goblins' `Asd2`/`Asd3`/`Asdg` are the same code with a factor of 1.
  Asds: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const t = api.getUnit(ctx.targetId);
    const cx = t ? t.x : ctx.x;
    const cy = t ? t.y : ctx.y;
    const fullR = d(lvl, 0, 100);
    const full = d(lvl, 1, 250);
    const partR = d(lvl, 2, 250);
    const part = d(lvl, 3, 100);
    const buildingFactor = d(lvl, 4, 1);
    for (const e of api.unitsInArea(cx, cy, Math.max(fullR, partR))) {
      if (e === caster) continue; // he dies below, not to his own blast
      // …and only what `targs1` names: "ground,structure,debris,tree,ward" — a flyer
      // overhead is untouched (issue #360).
      if (!api.admits(def, e) || !api.allows(caster, def, e)) continue; // …and a Clockwerk Goblin's row, `enemy,neutral`, spares its own side (tools/abilities-lab A 105)
      const ring = Math.hypot(e.x - cx, e.y - cy) <= fullR ? full : part;
      const amount = e.building ? ring * buildingFactor : ring;
      // …spell immunity or none (`blastDamage`), and less by its armour: 26.8 of 30 to a Footman
      // of 2 (tools/abilities-lab A 116).
      if (amount > 0) api.blastDamage(e, amount, caster.id, true);
    }
    if (def.specialArt) api.emitEffect(def.specialArt, cx, cy, 0);
    else if (def.targetArt) api.emitEffect(def.targetArt, cx, cy, 0);
    api.spendBlast(caster); // a Clockwerk Goblin also goes off as it DIES (`Sds6`) — and this was it
    api.blowUp(caster);
  },

  // Devour (Kodo Beast) — swallow an enemy land non-hero unit whole; it's digested inside
  // (tickDevour) and freed if the Kodo is slain first.
  Adev: devourSpell,
  // DEVOUR (CREEP) — `ACdv`, a code of its own rather than an alias of the Kodo's, and the
  // same swallow: the dragons, the Dragon Turtle and the Salamander Lord carry it beside the
  // `Advc` hold that digests. Its own Ubertip is the Kodo's with the creep's name in it, and
  // it points at the same column — "dealing <Advc,DataB1> damage per second to it. If the
  // creep is killed while the consumed unit is still digesting, the unit that was devoured
  // will be released" — so it is one behaviour under two ids (SimWorld.tickDevour).
  ACdv: devourSpell,

  // FRENZY (`Afzy`) — the quillbeasts' self-Bloodlust, and Bloodlust is not a metaphor: the
  // metadata declares `Blo1..Blo3` for "Ablo,ACbl,Afzy" together, so the columns ARE
  // Bloodlust's (DataA attack-speed 0.4, DataB movement 0.25) and its own Ubertip prints
  // both. `targs1` is "air,ground,self" and the button takes no target: the caster is the
  // only unit it can land on.
  Afzy: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    api.applyBuff(caster, { kind: "haste", group: "bloodlust", grow: d(lvl, 2, 0.3), timeLeft: dur(lvl, caster) || 20, sourceId: caster.id, value: d(lvl, 1, 0.25), value2: d(lvl, 0, 0.4), ...fx(def) });
  },

  // Unstable Concoction (Batrider) — the rider blows himself up on the target he has flown into
  // (SimWorld.tickDive). `Uco1..Uco4`: "Full Damage" (dataB, 600) to that target, and to whatever else stands
  // within "Full Damage Radius" (dataA — 0 in every stock row, so nobody), "Partial Damage" (dataD, 140) to
  // every other enemy its `targs1` admits — `air,neutral,enemy` — within dataC (200) of him.
  //
  // Every share is cut by its own victim's ARMOUR and by no attack type: 600 / (1 + 0.06 × armour) leaves a
  // Wind Rider of 570 with 35 at armour 2 and 148 at armour 7 ("Everything about Unstable Concoction", the
  // boards), and a spell-immune Destroyer takes it like the rest.
  Auco: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const t = api.getUnit(ctx.targetId);
    const cx = t ? t.x : ctx.x;
    const cy = t ? t.y : ctx.y;
    const full = d(lvl, 1, 600);
    const fullR = d(lvl, 0, 0);
    const reach = Math.max(fullR, d(lvl, 2, 200));
    const struck = enemiesInArea(api, caster, def, cx, cy, reach).filter((e) => e !== t);
    if (t && api.hostile(caster, t)) api.blastDamage(t, full, caster.id, true);
    for (const e of struck) {
      api.blastDamage(e, fullR > 0 && Math.hypot(e.x - cx, e.y - cy) <= fullR ? full : d(lvl, 3, 140), caster.id, true);
    }
    if (def.specialArt) api.emitEffect(def.specialArt, cx, cy, 0);
    api.blowUp(caster);
  },

  // Witch Doctor wards — each summons an immobile ward at the point (unitid1). Sentry
  // gives vision for free (an owned unit reveals fog); the Healing Ward's heal and the
  // Stasis Trap's proximity stun run in world.tickWards, keyed off the ward's own data.
  // Two of the three fade out once planted — see WARDS.
  Aeye: (api, caster, def, rank, ctx) => summonSpell(api, caster, def, rank, { count: 1, atPoint: true, ward: WARDS.Aeye }, ctx),
  Ahwd: (api, caster, def, rank, ctx) => summonSpell(api, caster, def, rank, { count: 1, atPoint: true, ward: WARDS.Ahwd }, ctx),
  Asta: (api, caster, def, rank, ctx) => summonSpell(api, caster, def, rank, { count: 1, atPoint: true, ward: WARDS.Asta }, ctx),

  // Berserk (Troll Berserker) — self only: attack dataB% faster (haste) but take dataC%
  // more damage (vuln) for the duration. dataA rides the haste's move-speed slot.
  Absk: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    const t = dur(lvl, caster) || 12;
    // A map that emptied the row's buff list still gets the engine's own: Test of Balance's Helm of
    // Battlethirst does, and its trigger then waits for `Bbsk` to leave the hero.
    const worn = buffIdOf(def, rank) ? fx(def) : wornAs(api, BERSERK_BUFF);
    // One berserk at a time, and the one that is running stays: the same map's Helm pressed under its
    // Sundering Blade (the same code with a buff of its own, `B00K`) spends its cooldown and changes
    // nothing, neither the buff nor its clock (1.30.4 client, the developer's recording at 18:30).
    if (caster.buffs.some((b) => b.group === "berserk" && b.kind === "haste" && (b.buffId ?? "") !== worn.buffId)) return;
    api.applyBuff(caster, { kind: "haste", group: "berserk", timeLeft: t, sourceId: caster.id, value: d(lvl, 0, 0), value2: d(lvl, 1, 0.5), ...worn });
    api.applyBuff(caster, { kind: "vuln", group: "berserk", timeLeft: t, sourceId: caster.id, value: d(lvl, 2, 0.5) });
  },

  // ======================================================================
  //  Melee hero abilities (dispatched on base code — see data/abilities.ts).
  //  Numbers read from the MPQ AbilityData.slk data columns (verified 2026-07).
  // ======================================================================

  // --- line / cone / area nukes ---

  // Shockwave (Tauren) — dataA damage to every enemy along an 800-long, 125-wide
  // line toward the target point (dataC = distance, area = width).
  //
  // THE MISSILE IS THE SPELL. `[AOsh] Missileart = ShockwaveMissile.mdl, Missilespeed =
  // 1050` — Shock Wave has no Targetart, no Areaeffectart and no Casterart, so that
  // travelling model is the whole of its art, and because it travels, it is also the
  // TIMING: a unit 800 out is struck three quarters of a second after the cast, not at
  // once. Hence launchWave rather than a sweep (see SpellApi.launchWave); the handler is
  // re-entered per unit as the front reaches it. The wave family is AOsh/AUcs/ANbf; Impale
  // and Forked Lightning name no missile and stay instant.
  AOsh: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    // dataB is the family's total-damage cap, `Osh2` "Maximum Damage" (spendWave).
    const cap = d(lvl, 1, 0);
    const allowance = waveAllowance(ctx, cap);
    const hit = (t: SimUnit) => {
      if (!api.hostile(caster, t)) return;
      const dmg = spendWave(allowance, cap, d(lvl, 0, 75));
      if (dmg <= 0) return;
      spendDealt(api, allowance, t, dmg, caster.id);
      if (t.hp > 0) mark(api, t, buffIdOf(def, rank), WAVE_MARK, caster.id);
    };
    const swept = api.getUnit(ctx.targetId);
    if (swept) return hit(swept); // the wave has just reached this one
    const dist = d(lvl, 2, 800);
    const half = lvl.area || 125;
    const endWidth = d(lvl, 3, 0) || half; // `Osh4` "Final Area"
    if (api.launchWave(caster, def, rank, { tx: ctx.x, ty: ctx.y, dist, halfWidth: half, endWidth, budget: cap })) return;
    for (const t of lineTargets(api, caster, def, ctx.x, ctx.y, dist, half, endWidth)) hit(t); // artless fallback
  },

  // Carrion Swarm (Dreadlord) — line nuke (dataC distance, area width), dataA per
  // unit up to a dataB total-damage cap. Travels as its own missile, like Shock Wave
  // (`[AUcs] Missileart = CarrionSwarmMissile.mdl, Missilespeed = 1100`), and each unit
  // the swarm reaches wears the Specialart (`CarrionSwarmDamage.mdl`) as it is bitten.
  AUcs: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const cap = d(lvl, 1, 300); // `Ucs2` "Max Damage" (spendWave)
    const allowance = waveAllowance(ctx, cap);
    const hit = (t: SimUnit) => {
      if (!api.hostile(caster, t)) return;
      const dmg = spendWave(allowance, cap, d(lvl, 0, 75));
      if (dmg <= 0) return; // the swarm has nothing left to bite with
      spendDealt(api, allowance, t, dmg, caster.id);
      mark(api, t, buffIdOf(def, rank), WAVE_MARK, caster.id);
      if (def.specialArt) api.emitEffect(def.specialArt, t.x, t.y, t.id);
    };
    const swept = api.getUnit(ctx.targetId);
    if (swept) return hit(swept);
    const dist = d(lvl, 2, 700);
    const half = lvl.area || 100;
    const endWidth = d(lvl, 3, 0) || half; // `Ucs4` "Final Area"
    if (api.launchWave(caster, def, rank, { tx: ctx.x, ty: ctx.y, dist, halfWidth: half, endWidth, budget: cap })) return;
    for (const t of lineTargets(api, caster, def, ctx.x, ctx.y, dist, half, endWidth)) hit(t);
  },

  // Impale (Crypt Lord) — "shooting spiked tendrils out in a straight line, dealing
  // <AUim,DataC1> damage and hurling enemy ground units into the air in their wake"
  // (`UndeadAbilityStrings [AUim]`). A wave like its Osh/Ucs cousins, and the game names
  // its columns in `UI\WorldEditStrings.txt`: `Uim1` **Wave Distance** (600), `Uim2`
  // **Wave Time (seconds)** (0.3 — so the tendrils cross the line at 2000 units a second),
  // `Uim3` **Damage Dealt** (75/120/165) and `Uim4` **Air Time (seconds)** (1).
  //
  // Its art is the ONE case in the family that is not a missile: `[AUim]` names no
  // `Missileart` at all, only `Specialart = ImpaleMissTarget.mdl` — a single tendril. The
  // spell is a ROW of them bursting out of the ground as the wave passes, so it launches
  // with a `trail` instead: one tendril every half-width, which lays them shoulder to
  // shoulder down a line whose width is `Area1`.
  //
  // A unit it catches is HURLED: the buff's carrier (`[BUim] Effectart = ImpaleHitTarget.mdl`,
  // `Effectattach = sprite,first`) bursts up under it and its body rides the tendril's
  // `Sprite First Ref` up and back down (docs/spell-fx.md § Carriers). The flight is its own
  // short stun lasting `Uim4` Air Time — the renderer times the tendril's clip to it — beside
  // the ordinary one, which wears the row's Targetart (the Storm Bolt stars overhead). In the air
  // it is untouchable, the damage is the LANDING's, and the row's Dur1 2 s (HeroDur1 1 s) runs from
  // the ground: caught at 2.63, hurt at 3.56, free at 5.63 (tools/abilities-lab A 55, 56).
  //
  // Since 1.32.6 the row says whether it is untouchable: DataF (`Uim6`) is 1 on `AUim` and 0 on the
  // creeps' `ACmp`, and a victim of the first is NOT invulnerable in the air (Reforged 3.0.1,
  // tools/items-lab E 497). A 1.30.4 row has no such column and reads 0. (DataE, "cannot be
  // interrupted", asks nothing of us: the wave is let go whole, and no order takes it back.)
  AUim: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const hit = (t: SimUnit) => {
      if (!api.hostile(caster, t) || !api.admits(def, t) || t.magicImmune) return; // …an immune one is not even lifted (A 55)
      const worn = fx(def);
      const carrier = api.buffCarrierOf(worn.buffId);
      const air = Math.max(0, d(lvl, 3, 1));
      api.applyBuff(t, { kind: "stun", timeLeft: air + (dur(lvl, t) || 1), sourceId: caster.id, ...worn });
      if (air <= 0) return api.spellDamage(t, d(lvl, 2, 75), caster.id);
      api.applyBuff(t, { kind: "stun", group: IMPALE_AIR_GROUP, timeLeft: air, sourceId: caster.id, buffId: worn.buffId, art: "", fx: carrier ? [carrier] : [] });
      api.hurl(t, air, d(lvl, 2, 75), caster.id, d(lvl, 5, 0) === 1);
    };
    const swept = api.getUnit(ctx.targetId);
    if (swept) return hit(swept);
    const dist = d(lvl, 0, 600);
    const half = (lvl.area || 250) / 2;
    const time = d(lvl, 1, 0.3);
    api.emitEffect(IMPALE_CASTER_ART, caster.x, caster.y, caster.id); // the Crypt Lord's slam
    if (api.launchWave(caster, def, rank, {
      tx: ctx.x, ty: ctx.y, dist, halfWidth: half,
      speed: time > 0 ? dist / time : 2000, // "Wave Time" is the whole run, not a speed
      trail: def.specialArt ? { art: def.specialArt, step: half } : undefined,
    })) return;
    for (const t of lineTargets(api, caster, def, ctx.x, ctx.y, dist, half)) hit(t);
  },

  // Breath of Fire (Brewmaster) — cone/line of flame: dataA damage (dataC distance,
  // area width) to enemies in front of the caster.
  //
  // …and it IGNITES what Drunken Haze has soaked: "Units that have Drunken Haze on them will
  // ignite and burn for <ANbf,DataE1> damage per second over <ANbf,Dur1> seconds"
  // (NeutralAbilityStrings `[ANbf]` Ubertip). DataE is the burn — 5/10/15 in 1.30.4, 7/14/21
  // from 1.31.0 — `Dur` its 5 seconds, and the burn wears the row's own `BuffID1` = `BNbf`
  // ("This unit has been hit by Breath of Fire; it will take damage over time", Targetart
  // `BreathOfFireDamage.mdl`). A unit with no haze on it takes the initial damage only.
  ANbf: (api, caster, def, rank, ctx) => breath(api, caster, def, rank, ctx, false),

  // Breath of Frost (`[ACbf]`, the Blue Dragonspawn Overseer `nbdo`) — Breath of Fire in blue,
  // under a code of its own: the same `Ucs1..4` wave row (DataA damage, DataB its cap at 99999,
  // DataC 800 out, Area1 150 wide), its own missile (`Missileart = BreathOfFrostMissile.mdl`,
  // `Missilespeed = 1050`) and its own burn buff (`BCbf`, `Targetart = BreathOfFrostTarget.mdl`).
  // The one rule it does NOT share is the haze: "Breathes a cone of frost at enemy units that
  // deals <ACbf,DataA1> initial damage, and <ACbf,DataE1> damage per second over <ACbf,Dur1>
  // seconds" (NeutralAbilityStrings `[ACbf]`) — every unit it reaches takes the 7 a second for
  // 5 seconds, haze or not (warcraft.wiki.gg, Blue Dragonspawn Overseer: 50 initial and 7 per
  // second over 5). Nothing in the row or the tooltip slows.
  ACbf: (api, caster, def, rank, ctx) => breath(api, caster, def, rank, ctx, true),

  // Forked Lightning (Naga) — cast ON AN ENEMY UNIT; the cone of bolts fans out from the
  // Sea Witch through it, hitting up to dataB units for dataA damage each.
  //
  // The game says the aim in its own words: `NeutralAbilityStrings [ANfl]` Ubertip level 1
  // is "Calls forth a cone of lightning ON A TARGET ENEMY UNIT, hitting up to <ANfl,DataB1>
  // enemy units for <ANfl,DataA1> damage." It reads as a point spell in the tables — it has
  // a cast Range AND an Area, and it shares Carrion Swarm's `Ucs3`/`Ucs4` (distance, final
  // width) meta fields — which is exactly the trap: `Rng1`/`Area1` cannot tell a point spell
  // from a unit-target one, and only the tooltip can (see the recipe in audit-abilities.mjs).
  ANfl: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    // The cone is the family's line (dataC long, `area` widening to dataD: waveWidth), aimed
    // THROUGH the target.
    // The target itself is hit whether or not the geometry catches it: it is what was aimed
    // at, and the rest of the fan is who else stands in the way.
    const swept = lineTargets(api, caster, def, t.x, t.y, d(lvl, 2, 900), lvl.area || 125, d(lvl, 3, 0) || lvl.area || 125);
    const targets = [t, ...swept.filter((o) => o !== t)].filter((o) => api.hostile(caster, o));
    // Forked: every target gets its OWN bolt from the caster, all at once — that fan of
    // bolts is the whole look of the spell — and its own IMPACT, which is the row's
    // `Specialart` (`[ANfl] Specialart=…\Bolt\BoltImpact.mdl`, the spark where each bolt
    // lands). A map can lean on the impact alone: DotA's Shadow Shaman names a lightning type
    // (`ETHE`) no LightningData.slk defines, and its whole look is `Specialart` =
    // `war3mapImported\ForkedLightningOrange.mdx`, so drawing only the bolt drew nothing.
    for (const o of targets.slice(0, d(lvl, 1, 3))) {
      api.spellDamage(o, d(lvl, 0, 85), caster.id);
      api.emitLightning(bolts(def)[0], caster, o);
      if (def.specialArt) api.emitEffect(def.specialArt, o.x, o.y, o.id, 0, def.specialAttach);
    }
  },

  // Fan of Knives (Warden) — `Efk1 "Damage Per Target"` to every enemy round her, capped in total by
  // `Efk2 "Maximum Total Damage"`: past the cap the damage is shared, not the bodies counted off.
  //
  // WHO is hit is settled in one ring the instant she throws; the blades only carry it there. All of
  // it is measured on the 1.30.4 client and on Reforged, which agree (tools/abilities-lab A 91, 92):
  //  - The ring is `Area1` from HULL TO HULL, hers as well as theirs, where every other ring round a
  //    caster starts at his centre. At 400 it takes a Footman 461 away (31 + her 32) and not a hero at
  //    474; at 475 an Ogre at 520 (48) and not a Gryphon at 517 (8).
  //  - The blades are missiles: `[AEfk] Missileart` at `Missilespeed` 700, thrown at the press. The
  //    damage lands 0.56-0.75 s later at those distances and 0.19 s later at 150.
  // Whom she cannot see she cannot hit: nobody in the fog (chainFrom's video), and an invisible or a
  // burrowed unit only while it is detected (Liquipedia, Warden). Nor an ethereal one (the same page;
  // the damage is Enhanced, FIELD_PIERCES_SPELL_IMMUNITY's source).
  //
  // `Effectart`, the fan itself, is not emitted here: it flies with her spin and stands where she
  // threw it (world.ts CAST_START_ART).
  AEfk: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    const hit = enemiesInArea(api, caster, def, caster.x, caster.y, (lvl.area || 400) + caster.radius)
      .filter((t) => !t.ethereal && api.sees(caster, t.x, t.y) && !api.undetected(caster, t));
    const per = d(lvl, 0, 75);
    const cap = d(lvl, 1, 0);
    const each = cap > 0 && hit.length * per > cap ? cap / hit.length : per;
    for (const t of hit) api.throwBlade(caster, t, def, rank, each);
  },

  // War Stomp (Tauren) — slam: dataA damage + a stun (dur/herodur) to the enemies within `area` its
  // row admits. `ground` spares a flyer by itself, and that is all that may: Test of Balance writes
  // `UNIT_IF_TARGETED_AS` = ground onto every creep, and there the 1.30.4 client's stomp hurts and
  // stuns a Dragonhawk Rider in the air (the developer's recording).
  AOws: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id);
    // The cracked ground: `[AOws] Casterart` (WarStompCaster.mdx) parks `UBRxTHND` — UberSplatData
    // `THND`, Thunder Clap's own scorch — which the renderer lays only off a missile's Death.
    api.emitSplat("THND", caster.x, caster.y);
    for (const t of enemiesInArea(api, caster, def, caster.x, caster.y, lvl.area || 250).slice(0, MAX_AREA_TARGETS)) {
      api.spellDamage(t, d(lvl, 0, 25), caster.id);
      // fx(def) → the shared stun buff BPSE's Targetart (ThunderclapTarget.mdx, `overhead`) —
      // the swirl every stunned unit wears. Without it War Stomp stunned in silence.
      api.applyBuff(t, { kind: "stun", timeLeft: dur(lvl, t) || 2, sourceId: caster.id, ...fx(def) });
    }
  },

  // Frost Nova (Lich) — the missile impacts one unit; dataB to the primary target,
  // dataA to EVERYTHING within `area` — the primary target included — and a movement/attack
  // slow to all of them.
  //
  // The target takes BOTH. `AbilityData.slk` says so by what it does NOT do: `DataB` (target
  // damage) is 100 at every rank while `DataA` (nova damage) climbs 50/100/150, and the
  // Lich's 150/200/250 on the unit he aims at — the numbers every guide quotes — is only
  // reachable as their SUM. The tooltip's "<DataB> damage to the target, and <DataA> nova
  // damage" is a description of two blows, not of an either/or. Skipping the target in the
  // nova loop left a rank-3 Nova doing 100 to the one unit it was cast on.
  AUfn: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    // The nova ring is `[AUfn] Effectart = …\Undead\FrostNova\FrostNovaTarget.mdl`. The row
    // has no TargetArt at all, so the old reach for `targetArt` drew nothing — and took the
    // cast sound with it, because the WAV (FrostNovaTarget1.wav) is resolved off the model.
    if (def.effectArt) api.emitEffect(def.effectArt, t.x, t.y, 0);
    api.spellDamage(t, d(lvl, 1, 100), caster.id);
    const frozen = enemiesInArea(api, caster, def, t.x, t.y, lvl.area || 200).slice(0, MAX_AREA_TARGETS);
    // The CREEP's nova is capped, `[ACfn] DataE` = 400 from 1.32.9: the ring's 50 is whole for eight
    // bodies and shared by more ("Everything about AoE Damage", 19:20).
    const cap = d(lvl, 4, 0);
    const ring = cap > 0 ? Math.min(d(lvl, 0, 50), cap / Math.max(1, frozen.length)) : d(lvl, 0, 50);
    for (const o of frozen) {
      api.spellDamage(o, ring, caster.id);
      // …and the frozen unit wears `Bfro`'s own art (FrostDamage.mdl) for as long as it is
      // slowed — the shared "Slowed" buff (CommonAbilityStrings `[Bfro] Bufftip=Slowed`) Frost
      // Armor and the Frost Attacks also apply. AUfn's `BuffID` is `Bfro` at every rank (ACfn,
      // the creep's, too) and its Data columns are its two damages and nothing else, so the
      // magnitude is the buff's, not the spell's: `Units\MiscGame.txt`
      // `FrostMoveSpeedDecrease` / `FrostAttackSpeedDecrease` (0.5 / 0.25) — which is exactly
      // Liquipedia's Frost Nova card ("Debuff: Slowed … Movement Speed -50%, Attack Speed -25%",
      // Template:SpellCard/AUfn) and its Slowed card, which lists Frost Nova as a source. Read
      // through orbs.ts so a map's war3mapMisc.txt reaches it like every other frost source.
      api.applyBuff(o, { kind: "slow", group: "frostnova", timeLeft: dur(lvl, o) || 4, sourceId: caster.id, value: slowedMove(), value2: slowedAttack(), ...fx(def) });
    }
  },

  // Chain Lightning (Far Seer) — bounces to dataB targets, losing dataC of the
  // damage each jump (area = jump range, dataA = base damage).
  AOcl: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    const chain = chainFrom(api, caster, def, t, d(lvl, 1, 4), lvl.area || 500, true);
    const falloff = d(lvl, 2, 0.15);
    // The bolt IS the spell's art (CLPB caster→first, CLSB between the rest) — Chain
    // Lightning ships no TargetArt at all, which is why it used to land in silence.
    chainBolts(api, caster, def, chain);
    chain.forEach((u, i) => {
      // The first body is struck a hop after the cast and every other a hop after the one before it.
      api.chainLink(caster, u, (i + 1) * CHAIN_BOUNCE_DELAY, { damage: d(lvl, 0, 85) * Math.pow(1 - falloff, i), art: def.targetArt });
    });
  },

  // --- heals ---

  // Healing Wave (Shadow Hunter) — heals the target for dataA, then bounces to
  // dataB allies, losing dataC of the healing each jump.
  AOhw: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    const chain = chainFrom(api, caster, def, t, d(lvl, 1, 3), lvl.area || 500, false, undefined, true);
    const falloff = d(lvl, 2, 0.25);
    chainBolts(api, caster, def, chain); // HWPB then HWSB — the healing arc between allies
    chain.forEach((u, i) => {
      const link = { heal: d(lvl, 0, 130) * Math.pow(1 - falloff, i), art: def.targetArt };
      api.chainLink(caster, u, (i + 1) * CHAIN_BOUNCE_DELAY, link);
    });
  },

  // Tranquility (Keeper, ult) — rain of healing energy over everything friendly around the
  // KEEPER. It takes no target at all: `Rng1` is "-" in the SLK (see KNOWN_ABILITIES), so
  // pressing the button IS the cast and the circle is centred on the caster, not on a spot
  // the player picks. Columns Etq1..Etq4:
  //   DataA "Life Healed"                40    per interval
  //   DataB "Heal Interval"              1
  //   DataC "Building Reduction"         1     the share a structure gets (see landWave)
  //   DataD "Initial Immunity Duration"  3     the tooltip names it; nothing else reads it
  //
  // Both models come from outside the ability row, which is why it used to rain nothing:
  //   [XEtq] Effectart = …\NightElf\Tranquility\Tranquility.mdl  (EfctID1 — the downpour)
  //          Effectsoundlooped = TranquilityLoop
  //   [AEtr] Targetart = …\Tranquility\TranquilityTarget.mdl      (BuffID1 — worn by each
  //          healed unit; note the buff id is an ABILITY row, see the buff index)
  //
  // It is a CHANNEL and obeys Starfall's rules (tools/tests/sim-starfall-test.cjs): moving, a stun or
  // a pressed potion ends it, and the healing ends WITH it — which is why it heals wave by wave
  // off the field (`healPerWave`) instead of handing every ally a 15-second heal-over-time at
  // the press, which kept healing after any interrupt and never reached a unit that walked in.
  // The downpour is the CASTER's model for the same reason (`casterArt`: Birth, Stand, and
  // Death the frame the channel breaks) rather than a clock that ran its full length regardless.
  // And like Starfall, casting it ends a Potion of Invulnerability and leaves an Anti-magic
  // Potion alone.
  AEtq: (api, caster, def, rank) => {
    api.endBuffGroup(caster, ITEM_INVULN_GROUP);
    const lvl = def.levelData[rank - 1];
    const total = lvl.heroDuration || lvl.duration || 30;
    const area = lvl.area || 900;
    const interval = d(lvl, 1, 1) || 1;
    const worn = fx(def);
    // DataD: the seconds the Keeper cannot be hurt as it begins, wearing `Bvul` (tools/abilities-lab
    // A 54). 3 in 1.30.4's table, 1 in 1.31.0's, none since.
    if (d(lvl, 3, 0) > 0) api.applyBuff(caster, { kind: "invuln", group: "tranquility:ward", timeLeft: d(lvl, 3, 0), sourceId: caster.id, buffId: "Bvul", undispellable: true, ...api.buffFxOf("Bvul") });
    api.addSpellField({
      code: def.code, x: caster.x, y: caster.y, area,
      damagePerWave: 0, waves: Math.max(1, Math.round(total / interval)), interval,
      casterId: caster.id, art: "", loopSound: fieldLoop(def), casterArt: fieldArt(def),
      healPerWave: d(lvl, 0, 40), buildingReduction: d(lvl, 2, 1),
      healBuff: { group: "tranquility", art: worn.art, fx: worn.fx, buffId: worn.buffId, level: buffLevel(def, rank) },
    });
  },

  // Healing Spray (Alchemist) — the Alchemist lobs potion bottles into the area, wave after
  // wave. It shares Cluster Rockets' Data row (AbilityMetaData `Ncs1..Ncs5`,
  // useSpecific=ANhs,ANcs) with one column of its own (`Nhs6`):
  //   DataA "Damage Amount"    30/45/60   ← HEALING here: `targs1` is friend,self,…
  //   DataB "Damage Interval"  1
  //   DataC "Missile Count"    6          bottles per wave
  //   DataD "Max Damage"       280/385/490  the cap over the whole spray
  //   DataF "Wave Count"       3/4/5
  // Its Ubertip says what a wave IS: "Sprays <DataF> waves of healing mist; each wave heals
  // <DataA> damage to all friendly units in an area." So it heals WAVE BY WAVE, whoever is in
  // the circle when the bottles land (healPerWave) — not a heal-over-time handed out at the
  // press to whoever happened to be standing there. "Max Damage" is the budget, a wave's share
  // of it (maxHealPerWave), split past that as a hurting wave's cap is.
  //
  // The bottles are THROWN (SpellFieldInit.thrown): `Missileart = …\Other\HealingSpray\
  // HealBottleMissile.mdl` at the row's own `Missilespeed` 700 and `Missilearc` 0.4, six to a
  // wave. The flash on each healed unit is on the EFFECT OBJECT (`[XNhs] Specialart = …\Human\
  // Heal\HealTarget.mdl`) — the ability row has no Casterart, Targetart or Areaeffectart at all
  // — and `BNhs` "This unit is being healed by Healing Spray" is worn while the waves reach it.
  ANhs: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const interval = d(lvl, 1, 1) || 1;
    const waves = Math.max(1, d(lvl, 5, 3));
    const cap = d(lvl, 3, 0);
    const worn = fx(def);
    api.addSpellField({
      code: def.code, x: ctx.x, y: ctx.y, area: lvl.area || 250, damagePerWave: 0,
      waves, interval, casterId: caster.id,
      art: def.missileArt, artPerWave: Math.max(1, d(lvl, 2, 6)),
      thrown: { speed: def.missileSpeed, arc: def.missileArc },
      healPerWave: d(lvl, 0, 30), maxHealPerWave: cap > 0 ? cap / waves : 0,
      healArt: def.fxSpecialArt || undefined,
      healBuff: { group: "healingspray", art: worn.art, fx: worn.fx, buffId: worn.buffId, level: buffLevel(def, rank) },
    });
  },

  // --- disables / debuffs ---

  // Entangling Roots (Keeper) — root a target in place, DISARM it, and deal dataA damage per
  // second for the duration. The disarm rides the `root` buff's group ("roots"): world.ts
  // derives SimUnit.disarmed from it, which is what sets this net apart from Ensnare and Web.
  AEer: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.admits(def, t)) return;
    const lvl = def.levelData[rank - 1];
    const d0 = dur(lvl, t) || 9;
    api.applyBuff(t, { kind: "root", group: "roots", timeLeft: d0, sourceId: caster.id, value: 1, ...fx(def) });
    api.applyBuff(t, { kind: "dot", group: "roots", timeLeft: d0, sourceId: caster.id, value: d(lvl, 0, 15) });
  },

  // Sleep (Dreadlord, and the creeps' `ACsl`) — "Puts a target enemy unit to sleep for <Dur>
  // seconds. A sleeping unit can be awoken by attacking it." (UndeadAbilityStrings [AUsl]).
  //   Dur1/HeroDur1  15/4 · 35/8 · 55/12   the sleep (the hero short-change, via `dur`)
  //   DataA          2 at every rank        `Usl1` "Stun Delay" — the opening window Blizzard's
  //                                         buff list calls `[BUsp]` "Sleep pause buff", before
  //                                         `[BUst]` "Sleep stun buff": the sleeper is
  //                                         INVULNERABLE for it, so it cannot be woken yet
  // One `sleep` buff carries both halves: its `delay` is the Stun Delay (SimUnit.sleepWard),
  // and its clock runs the whole duration from the cast. Being a disable it stops a CHANNEL
  // the moment it lands (interruptForStun) — Sleep on a hero mid-Blizzard, Starfall,
  // Tranquility, Death and Decay or Earthquake ends the spell. Any damage after the ward
  // wakes it (landDamage), and nothing picks a sleeper as its own target (SimUnit.magicSleep).
  AUsl: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || t.building) return;
    const lvl = def.levelData[rank - 1];
    const ward = Math.max(0, d(lvl, 0, 2));
    api.applyBuff(t, { kind: "sleep", group: "sleep", timeLeft: dur(lvl, t) || 5, sourceId: caster.id, delay: ward, ...fx(def) });
    // Its second buff, `[BUsp]`, is on for exactly the time nothing can wake or hurt the sleeper.
    if (ward > 0 && buffAt(def, 1, rank) !== buffIdOf(def, rank)) mark(api, t, buffAt(def, 1, rank), ward, caster.id);
  },

  // Hex (Shadow Hunter) — "Transforms an enemy unit into a random critter" (the Ubertip).
  // Not a stun: the critter WALKS, it just cannot attack or cast, at HEX_MOVE_SPEED. Its
  // `Dur1`/`HeroDur1` split (15/4 at rank 1) is the usual hero short-change. The creep row
  // `AChx` shares the code and lands here too.
  AOhx: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || api.popIllusion(t)) return;
    const lvl = def.levelData[rank - 1];
    api.hexUnit(t, lvl, { kind: "hex", group: "hex", timeLeft: dur(lvl, t) || 4, sourceId: caster.id, ...fx(def) });
  },
  // Polymorph (Sorceress, and the creeps' `ACpy`) — the same spell with a sheep for every body
  // (`DataB..E` = nshe/nshf/nsha/nshw) and a minute on the clock. One `group` with Hex, so the
  // two refresh each other rather than stacking two critters on one unit.
  Aply: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || api.popIllusion(t)) return;
    const lvl = def.levelData[rank - 1];
    api.hexUnit(t, lvl, { kind: "hex", group: "hex", timeLeft: dur(lvl, t) || 60, sourceId: caster.id, ...fx(def) });
  },

  // Banish (Blood Mage) — turn a target ETHEREAL for the duration (issue #49). While
  // ethereal the unit can't attack and takes NO physical damage, but takes +66% from
  // Magic/Spells (EtherealDamageBonus) — so Banish pulls a unit out of the melee and
  // hands it to your casters. It also slows movement by DataA ("Movement Speed
  // Reduction (%)"; DataB is the now-moot attack-speed cut). The banished unit wears
  // the ethereal BanishTarget glow the whole time — that model is the buff's own
  // TargetArt (def.buffArt), not the ability's (which is empty), so the renderer keeps
  // it attached while the buff lasts.
  AHbn: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    api.applyBuff(t, { kind: "ethereal", group: "banish", timeLeft: dur(lvl, t) || 12, sourceId: caster.id, value: d(lvl, 0, 0.5), ...fx(def) });
  },

  // Doom (Pit Lord, ult) — the curse is only half of it. `Ndo1..Ndo3` + `UnitID1`:
  //   DataA "Damage Per Second"            40
  //   DataB "Number of Summoned Units"     1
  //   DataC "Summoned Unit Duration (s)"   120
  //   UnitID1                              nba2 — a DOOM GUARD
  // "…until the unit dies, at which point a Doom Guard is summoned in its place" — and it
  // is UNDISPELLABLE, which is the reason the row lists no duration column at all: Doom
  // runs until it kills. So the curse goes on with no clock and the death half rides the
  // mark, exactly as Black Arrow's minion does (both are raised in world.ts orbDeathEffects).
  //
  // Its two buffs split the same way: `[BNdo] Targetart = …\Other\Doom\DoomTarget.mdl` is
  // the fire the doomed unit wears, `[BNdi] Effectart = …\Doom\DoomDeath.mdl` is what plays
  // when it goes.
  ANdo: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    api.applyBuff(t, { kind: "dot", group: "doom", timeLeft: Infinity, sourceId: caster.id, value: d(lvl, 0, 40), undispellable: true, ...fx(def) });
    api.markDoom(t, caster, def, rank);
    // It can only walk and fight: nothing on its card answers ("Everything about Doom", 4:03-8:01 —
    // spells, autocasts, passives, a worker's work; `SimUnit.doomed` turns the passives off). And
    // `Ndo5` (DataE, since 1.32.6) is what is left of its speed; 1.30.4's own row has no such column.
    api.applyBuff(t, { kind: "silence", group: "doom:mute", timeLeft: Infinity, sourceId: caster.id, undispellable: true, art: "" });
    const pace = d(lvl, 4, 0);
    if (pace > 0) api.applyBuff(t, { kind: "slow", group: "doom:slow", timeLeft: Infinity, sourceId: caster.id, value: pace, value2: 0, undispellable: true, art: "" });
  },

  // Parasite (Naga Summoner, Eredar) — "Afflicts a target enemy unit with a deadly parasite that
  // deals <ANpa,DataA1> damage per second for <ANpa,Dur1> seconds" (CampaignAbilityStrings [ANpa]).
  // Columns are the poisons' `Poi1..Poi4` (AbilityMetaData's useSpecific lists ANpa on all four) with
  // two of its own: DataA damage a second, DataD the Stacking Types — 8, "Kill unit", so unlike the
  // rest of the family its tick takes the last point — then `Npa5`/`Npa6`, the minion's, which are
  // the death's business (world.ts orbDeathEffects). The two slow factors (DataB/DataC) are 0 on
  // every row the game ships.
  ANpa: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.hostile(caster, t)) return;
    const lvl = def.levelData[rank - 1];
    const time = dur(lvl, t) || 30;
    api.applyBuff(t, { kind: "dot", group: "parasite", timeLeft: time, sourceId: caster.id, value: d(lvl, 0, 5), nonLethal: (d(lvl, 3, STACK_KILLUNIT) & STACK_KILLUNIT) === 0, ...fx(def) });
    api.markParasite(t, caster, def, rank);
  },

  // Soul Burn (Firelord) — a damage-over-time burn that also silences the target.
  ANso: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    const d0 = dur(lvl, t) || 6;
    api.applyBuff(t, { kind: "dot", group: "soulburn", timeLeft: d0, sourceId: caster.id, value: d(lvl, 0, 7), ...fx(def) });
    api.applyBuff(t, { kind: "silence", group: "soulburn", timeLeft: d0, sourceId: caster.id });
    // …"and reduce attack damage by <ANso,DataC1,%>%" (Ubertip) — one of the three −50 % debuffs
    // "Everything about Negative Damage" piles on one unit.
    if (d(lvl, 2, 0) > 0) api.applyBuff(t, { kind: "damagePct", group: "soulburn", timeLeft: d0, sourceId: caster.id, value: -d(lvl, 2, 0) });
  },

  // Acid Bomb (Alchemist) — "Hurls a flask of acid at a target. The flask breaks upon
  // impact, splashing a powerful acid on nearby hostile units" (Ubertip): a UNIT-target
  // throw whose `Area1` = 200 splashes around whoever it lands on — the same shape as the
  // Brewmaster's Drunken Haze, which is the other half of the same idea. Columns Nab3..Nab6,
  // and the old code was one column out on every one of them:
  //   DataC "Armor Penalty"      3/4/5     ← was read from DataD
  //   DataD "Primary Damage"     6/11/17   the PRIMARY target's dps
  //   DataE "Secondary Damage"   4/7/11    …and everyone else's ("slightly less damage")
  //   DataF "Damage Interval"    1
  //
  // Both halves are UNDISPELLABLE — Acid Bomb is on Liquipedia's Dispel roll-call of what no
  // dispel removes (`survivesDispel`), so the armour and the burn run their whole clock.
  //
  // No target is a flask whose target DIED under it: it breaks where the body fell, over
  // everybody round it at the SECONDARY damage (world.ts SPLASHES_WITHOUT_TARGET).
  ANab: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    const lvl = def.levelData[rank - 1];
    const life = lvl.duration || 15;
    const tick = d(lvl, 5, 1) || 1;
    for (const o of enemiesInArea(api, caster, def, t?.x ?? ctx.x, t?.y ?? ctx.y, lvl.area || 200)) {
      // The splash is stopped by a shield as well, and spends it (tools/items-lab E). On the one it
      // was thrown at, the whole bomb already was (applySpellEffect).
      if (o !== t && api.shielded(caster, o)) continue;
      api.applyBuff(o, { kind: "armor", group: "acid", timeLeft: life, sourceId: caster.id, value: -d(lvl, 2, 3), undispellable: true, ...fx(def) });
      api.applyBuff(o, { kind: "dot", group: "acid", timeLeft: life, sourceId: caster.id, value: (o === t ? d(lvl, 3, 6) : d(lvl, 4, 4)) / tick, beat: tick, undispellable: true });
    }
  },

  // Mana Burn (Demon Hunter) — burn up to dataA mana; deal that much damage.
  AEmb: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    const burned = api.burnMana(t, d(lvl, 0, 50));
    if (burned > 0) api.spellDamage(t, burned, caster.id);
    // dataB/dataC are named "Bolt Delay" and "Bolt Lifetime" — the MBUR beam's own timing.
    api.emitLightning(bolts(def)[0], caster, t, d(lvl, 2, 1), d(lvl, 1, 0.25));
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
  },

  // Shadow Strike (Warden) — a thrown dagger: `Esh5 "Initial Damage"` (75/150/225) on the
  // hit, then `Esh1 "Decaying Damage"` (10/30/45) every three seconds for `Dur1` = 15.1,
  // plus `Esh2 "Movement Speed Factor"` = 0.5 of a slow.
  //
  // Those three seconds are the ability's `Cast1` column, and its own Ubertip is what proves
  // it: "…dealing <AEsh,DataE1> initial damage, and <AEsh,DataA1> damage every
  // <AEsh,Cast1> seconds for <AEsh,Dur1> seconds." `Cast` on this row is the POISON TICK,
  // not a casting time — which is why the Warden used to stand still for three seconds
  // before throwing (see world.ts CAST_TIME_IS_NOT_A_WINDUP). `value` is per second, so the
  // per-tick figure is divided by the interval; the first bite is one interval after the hit.
  //
  // Both halves are UNDISPELLABLE: Shadow Strike is on Liquipedia's Dispel roll-call of what
  // no dispel removes, and it is a POISON besides (`survivesDispel`).
  AEsh: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    const d0 = dur(lvl, t) || 15.1;
    const tick = lvl.castTime || 3;
    api.spellDamage(t, d(lvl, 4, 75), caster.id);
    api.applyBuff(t, { kind: "dot", group: "shadowstrike", timeLeft: d0, sourceId: caster.id, value: d(lvl, 0, 10) / tick, beat: tick, beatIn: tick, undispellable: true, ...fx(def) });
    // The slow comes back a step a second, `Esh4` "Decaying Power" (3) the curve it does it on: a
    // Paladin struck to 150 walks 172, 195, 215, 232… (tools/items-lab E 478, tools/abilities-lab K 1973).
    api.applyBuff(t, { kind: "slow", group: "shadowstrike", timeLeft: d0, sourceId: caster.id, value: d(lvl, 1, 0.5), value2: d(lvl, 2, 0), undispellable: true, regain: 1, regainPower: d(lvl, 3, 0) || undefined });
  },

  // Howl of Terror (Pit Lord) — enemies in `area` deal dataA less attack damage, and each wears
  // `[BNht] Targetart` HowlTarget.mdx for as long. That model parks `SNDXASPL` (AnimLookups →
  // "SpiritLink" → SpiritLink1.wav) on its Birth, beside the howl itself (HowlCaster.mdx).
  ANht: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id);
    for (const t of enemiesInArea(api, caster, def, caster.x, caster.y, lvl.area || 500)) {
      if (!t.weapon) continue; // as Roar's (`Aroa`)
      api.applyBuff(t, { kind: "damagePct", group: "howl", timeLeft: lvl.duration || 15, sourceId: caster.id, value: -d(lvl, 0, 0.3), ...fx(def) });
      soundWorn(api, t, def, "howl");
    }
  },

  // Drunken Haze (Brewmaster) — a flask thrown at ONE unit that splashes over the ones
  // beside it: "Drenches enemy units in alcohol, causing their movement speed to be reduced
  // by <ANdh,DataC1,%>%, and have a <ANdh,DataB1,%>% chance to miss on attacks" (Ubertip).
  // Its `targs1` is `air,ground,enemy,organic,neutral` and `Rng1` = 550 — a unit-target
  // ability whose `Area1` = 200 is the splash around the one you hit, not a circle you aim
  // at the ground. (Same shape as Acid Bomb, the Alchemist's version of the same throw.)
  // Its columns are the shared Silence row (`silenceStates`):
  //   DataB "Chance To Miss (%)"       0.45/0.65/0.8
  //   DataC "Movement Speed Modifier"  0.15/0.3/0.5, a POSITIVE number that slows
  ANdh: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId); // none = it died under the flask, as for Acid Bomb
    const lvl = def.levelData[rank - 1];
    const states = silenceStates(lvl, 1);
    // A shield saves the one it was thrown at and nobody beside him (tools/items-lab E).
    const blocked = !!t && api.shielded(caster, t);
    for (const o of enemiesInArea(api, caster, def, t?.x ?? ctx.x, t?.y ?? ctx.y, lvl.area || 200)) {
      if (blocked && o === t) continue;
      applySilenceStates(api, o, def, states, "haze", dur(lvl, o) || 12, caster.id);
    }
  },

  // Silence (Dark Ranger) — enemies in the area can't cast for the duration: DataA 8, "spells",
  // and nothing else on the stock row (`silenceStates`).
  ANsi: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    // `[ANsi] Effectart = …\Other\Silence\SilenceAreaBirth.mdl` — the dark ring that
    // slams down over the area. The row names no Areaeffectart, so the old read drew
    // nothing and the spell was also silent (Silence1.wav resolves off this model).
    if (def.effectArt) api.emitEffect(def.effectArt, ctx.x, ctx.y, 0);
    const states = silenceStates(lvl, -1);
    for (const t of enemiesInArea(api, caster, def, ctx.x, ctx.y, lvl.area || 300)) {
      // A Silence that stops spells alone takes nobody without a mana bar (tools/items-lab B, `BNsi`).
      if (t.maxMana <= 0 && states.every((st) => st.kind === "silence")) continue;
      // `dur`: 16/20/24 s on a unit and `HeroDur` 8/10/12 on a hero or a resistant body. It
      // used to be `Dur` for everyone, so a hero was silenced twice as long as the row allows.
      applySilenceStates(api, t, def, states, "silence", dur(lvl, t) || 8, caster.id);
    }
  },

  // --- point-AoE fields (Blizzard-style repeating waves) ---
  // (Blizzard AHbz and Rain of Fire ANrf both live up with the Archmage's spells.)

  // Flame Strike (Blood Mage) — reached only when the row's Casting Time has been stood out after
  // the cast itself (tickCast, STRIKES_AFTER_CAST), so moving the Blood Mage before ignition aborts
  // here and leaves just the gong + vortex and a wasted cast — matching WC3 (Liquipedia: Blood
  // Mage). At ignition the plain FlameStrike pillar
  // erupts ONCE (its ~7.2s "birth" clip is the lingering fire), then FlameStrikeEmbers
  // paint the burning circle: 9 in a ring around the area + 1 at the centre.
  //
  // Damage is TWO phases, straight from the MPQ AHfs fields (verified 2026-07 against the
  // SLK + ubertip): the ubertip reads "burns ground units for N damage a second for
  // 3 seconds. As the pillar of flame subsides, units within the fire continue to take
  // minor damage." So the pillar deals "Full Damage Dealt" (dataA) every "Full Damage
  // Interval" (dataB, 0.33s) — L1 15/0.33s ≈ 45 dps, matching the tooltip's 45/80/110 —
  // for the FIRST THIRD of the duration (Dur=9 → 3s), then the subsiding "Half Damage
  // Dealt" (dataC) every "Half Damage Interval" (dataD, 1s) for the remaining two-thirds.
  // The old code spread dataA over the whole 9s as 1s waves (15 dps for 9s), so the burn
  // did far too little per second and lasted three times too long. Damage begins the instant this handler runs, since a field's first wave fires on its next tick (delay 0).
  AHfs: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const area = lvl.area || 200;
    // Eruption pillar: hold it ~7.2s so the whole "birth" fire plays out, not just 2s.
    api.emitEffect(FLAMESTRIKE_PILLAR, ctx.x, ctx.y, 0, 7.2);
    // Ring of embers marking the burning circle (see reference: a solid ring of flame
    // blobs with one in the middle). A ring a little inside `area` reads as a cohesive
    // ring rather than sparse dots on the rim.
    const ringR = area * 0.62;
    api.emitEffect(FLAMESTRIKE_EMBERS, ctx.x, ctx.y, 0); // centre
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2;
      api.emitEffect(FLAMESTRIKE_EMBERS, ctx.x + Math.cos(ang) * ringR, ctx.y + Math.sin(ang) * ringR, 0);
    }
    // The schedule is `Dur1` (9) and never `HeroDur1` (2.67): a hero duration is what an
    // effect lasts ON a hero, and this is a fire on the ground. It used to be picked off the
    // CASTER being a hero — which the Blood Mage always is — so the pillar burned for 0.89 s
    // (three waves, 45 damage) where the Ubertip says "for 3 seconds" (nine, 135), and the
    // whole spell for 2.67 s instead of 9 (issue #285). What 2.67 is FOR on this row is not
    // stated anywhere we have read; nothing here uses it.
    const total = lvl.duration || 9;
    const fullDur = total / 3; // the "3 seconds" full-damage pillar (Dur=9 → 3s)
    const fullInt = d(lvl, 1, 0.33) || 0.33; // Full Damage Interval
    const halfInt = d(lvl, 3, 1) || 1; // Half Damage Interval
    // Both phases spend out of one cap a wave, `Hfs6 "Maximum Damage"` (90/160/220): six bodies
    // take the whole tick and any more share it ("Everything about AoE Damage", 1:15 — seven take
    // 31.4 each, and the subsiding ticks are held to it too). `Hfs5 "Building Reduction"` as
    // Blizzard's.
    const cap = { maxDamagePerWave: d(lvl, 5, 0), buildingReduction: d(lvl, 4, 0), mark: buffIdOf(def, rank) };
    // Full-damage pillar: dataA every dataB, over the first third of the duration.
    api.addSpellField({ code: def.code, x: ctx.x, y: ctx.y, area, damagePerWave: d(lvl, 0, 15), waves: Math.max(1, Math.round(fullDur / fullInt)), interval: fullInt, casterId: caster.id, art: "", ...cap });
    // Subsiding "minor damage": dataC every dataD, for the remaining two-thirds — begins
    // once the pillar fades (delay = fullDur) so the two phases don't overlap.
    const halfDmg = d(lvl, 2, 0);
    const halfWaves = Math.max(0, Math.round((total - fullDur) / halfInt));
    if (halfDmg > 0 && halfWaves > 0) {
      api.addSpellField({ code: def.code, x: ctx.x, y: ctx.y, area, damagePerWave: halfDmg, waves: halfWaves, interval: halfInt, delay: fullDur, casterId: caster.id, art: "", ...cap });
    }
  },

  // Death and Decay (Lich, ult) — the plague field. Every number is its own row's:
  //   `Udd1 "Max Life Drained per Second (%)"` = 0.04 — a PERCENTAGE of each victim's
  //   maximum life, once a second, for `Dur1` = 35 over `Area1` = 300/400. That is what
  //   makes it the building-killer it is: 4% of a Town Hall's 1500 dwarfs 4% of a Ghoul's
  //   340, and a flat 20 (what this used to deal) had the ranking exactly backwards.
  //
  // Its art is on the effect object, not the ability: `[AUdd] EfctID1 = XUdd`, and
  // `[XUdd] Effectart = …\Undead\DeathandDecay\DeathandDecayTarget.mdl` with
  // `Effectsoundlooped = DeathAndDecayLoop`. `[AUdd]` itself names no art and no sound at
  // all, which is why the field ran invisibly and in silence. The per-victim rot is
  // `[BUdd] Targetart = …\DeathandDecayDamage.mdl`, carried on the wave's own buff art.
  //
  // Trees: it clears a forest in the real game, but `targs1` is `air,ground,structure,ward`
  // with no `tree` — the flag list has no way to say it, so the ability does (fellsTrees).
  AUdd: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const waves = Math.max(6, Math.round(lvl.duration || 35));
    api.addSpellField({
      code: def.code, x: ctx.x, y: ctx.y, area: lvl.area || 300,
      damagePerWave: d(lvl, 0, 0.04), damagePctOfMax: true,
      waves, interval: 1, casterId: caster.id,
      // DeathandDecayTarget is ONE small purple spirit, not a pool — WC3 carpets the circle
      // with them. Ten a second, each living out its ~1.9s Stand clip, is what reads as the
      // rot spreading over the ground rather than as three dots on a lawn.
      art: fieldArt(def), loopSound: fieldLoop(def), artPerWave: 10, fellsTrees: true,
      mark: buffIdOf(def, rank),
    });
  },

  // Starfall (Priestess, ult) — channelled: stars rain on enemies around the
  // caster (dataA per wave, dataB apart) for the duration.
  //
  // Its two models are on two OTHER rows, and neither is a shard to scatter over the circle
  // (which is what `fieldArt` made of the first, the stars coming down as copies of the
  // caster's own swirl in random places):
  //   [XEsf] Effectart = …\Starfall\StarfallCaster.mdl   (EfctID1) — Birth/Stand/Death, held
  //          on the caster for the whole channel (casterArt). Its Birth carries SNDXAESF →
  //          AnimSounds `StarfallArea` → StarfallCaster1.wav, the cast's one sound.
  //   [AEsd] Targetart = …\Starfall\StarfallTarget.mdl   (BuffID1, attach origin) — a single
  //          Birth, played on EVERY unit each wave strikes and riding it (hitArt).
  //
  // Casting it ENDS a Potion of Invulnerability the Priestess is standing in — the stars do
  // not fall from an invulnerable caster. That is the potion's bubble (`[AIvu]`/`[AIvl]`,
  // buff `Bvul`) and nothing else: an Anti-magic Potion (`AIxs`, spell immunity on
  // `item:antimagic`) drunk before the cast is NOT an invulnerability and stays on her, so
  // this names the one group rather than dispelling.
  AEsf: (api, caster, def, rank) => {
    api.endBuffGroup(caster, ITEM_INVULN_GROUP);
    const lvl = def.levelData[rank - 1];
    const interval = d(lvl, 1, 1.5) || 1.5;
    const waves = Math.max(4, Math.round((lvl.duration || 45) / interval));
    const hit = fx(def).fx[0];
    // DataC "Building Reduction" 0.35 — a structure takes 35% of a wave (landWave).
    api.addSpellField({
      code: def.code, x: caster.x, y: caster.y, area: lvl.area || 800, damagePerWave: d(lvl, 0, 50), waves, interval, casterId: caster.id,
      buildingReduction: d(lvl, 2, 0.35),
      art: "", loopSound: fieldLoop(def), casterArt: def.fxArt, hitArt: hit?.path ?? "", hitAttach: hit?.attach,
      mark: buffIdOf(def, rank),
    });
  },

  // Stampede (Beastmaster, ult) — a herd of thunder lizards runs past the Beastmaster the way he is
  // facing, each on a line of its own, and one that MEETS an enemy explodes on it ("Calls down hordes
  // of rampaging thunder lizards to explode upon the Beastmaster's enemies. Each exploding lizard
  // deals <ANst,DataC1> damage"). AbilityMetaData names all five columns (Nst1..Nst5):
  //   DataA "Beasts Per Second"        2      → one sets off every 0.5s for the 30s duration
  //   DataB "Beast Collision Radius"   55     how near a body a beast has to pass to meet it
  //   DataC "Damage Amount"            60     what its explosion deals…
  //   DataD "Damage Radius"            275    …and how wide
  //   DataE "Damage Delay"             0.2    …and how long after it
  //   Area1                            1000   the ground it crosses: from this far behind him to this
  //                                           far ahead, on lines out to this far either side
  //   Missilespeed                     500    how fast
  // The run is a recording of 1.30.4 (SimWorld.looseBeast). The click is only a HEADING, which is why
  // it is aimed with the bare reticle (NO_AOE_CURSOR).
  //
  // The beast is the ability's Missileart (StampedeMissile.mdl, the running lizard), its explosion
  // the Specialart (StampedeMissileDeath.mdl, the blood and the ring); `Effectsoundlooped =
  // StampedeLoop` is on the ability rather than on an effect object, which is what fieldLoop's
  // second half is for.
  ANst: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const perSec = Math.max(0.1, d(lvl, 0, 2));
    const total = lvl.heroDuration || lvl.duration || 30;
    const dx = ctx.x - caster.x;
    const dy = ctx.y - caster.y;
    const ang = Math.hypot(dx, dy) > 1 ? Math.atan2(dy, dx) : caster.facing;
    api.addSpellField({
      code: def.code, x: caster.x, y: caster.y, area: d(lvl, 3, 275),
      damagePerWave: d(lvl, 2, 60), impactDelay: d(lvl, 4, 0.2),
      waves: Math.max(1, Math.round(total * perSec)), interval: 1 / perSec, casterId: caster.id,
      art: "", loopSound: fieldLoop(def),
      herd: {
        art: def.missileArt, deathArt: def.specialArt, speed: def.missileSpeed || 500,
        reach: lvl.area || 1000, collision: d(lvl, 1, 55), dirX: Math.cos(ang), dirY: Math.sin(ang),
      },
    });
  },

  // Cluster Rockets (Tinker) — a salvo of rockets into the area. Its Data columns are the
  // SAME shared row Healing Spray uses (AbilityMetaData `Ncs1..Ncs5`, useSpecific=ANhs,ANcs):
  //   DataA "Damage Amount"      11.25/19.75/30.5   to each body, each interval
  //   DataB "Damage Interval"    0.25
  //   DataC "Missile Count"      6/12/18            rockets in ALL
  //   DataD "Max Damage"         105/195/300        one interval's budget (nine or ten bodies of it)
  //   DataE building factor      1
  //   DataF "Effect Duration"    1.01               how long the ground goes on hurting
  //   Dur1                       1.01               the stun (`[BNcs]`, the Thunder Clap stars)
  // The damage is the AREA's and not a rocket's: four intervals in 1.01 s at 11.25 is the 45 of the
  // tooltip ("dealing up to 45 damage"), and warcraft.wiki.gg's 79 and 122 "per Unit" are exactly
  // four of the other two. Read as a rocket's, every body in the circle took a share of each rocket
  // and nobody was stunned at all.
  //
  // The rockets are the picture: the ability's own Missileart, let go one at a time and each bound
  // for a spot of its own (SimWorld.fireSalvo). The burning ground opens as the FIRST one lands.
  ANcs: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const interval = d(lvl, 1, 0.25) || 0.25;
    const area = lvl.area || 200;
    const worn = fx(def);
    const delay = def.missileArt ? api.fireSalvo(caster, def, ctx.x, ctx.y, area, Math.max(1, Math.round(d(lvl, 2, 6)))) : 0;
    api.addSpellField({
      code: def.code, x: ctx.x, y: ctx.y, area, delay,
      damagePerWave: d(lvl, 0, 11.25), waves: Math.max(1, Math.floor((d(lvl, 5, 1.01) || 1.01) / interval + 1e-6)), interval,
      maxDamagePerWave: d(lvl, 3, 0), buildingReduction: d(lvl, 4, 1),
      stun: { duration: lvl.duration, heroDuration: lvl.heroDuration, art: worn.art, fx: worn.fx, buffId: STUN_BUFF, level: buffLevel(def, rank), hit: [] },
      mark: buffIdOf(def, rank), // `BNcs` beside the stun; its stars are the stun's own
      casterId: caster.id, art: def.missileArt ? "" : fieldArt(def), waveSound: !def.missileArt,
    });
  },

  // Volcano (Firelord, ult) — a wave of molten rock every few seconds. Its damage type is
  // NORMAL (Hive 316271, and Tasyen's own test in that thread: "Vulkan DAMAGE_TYPE_NORMAL"),
  // so it reaches a spell-immune unit (FIELD_PIERCES_SPELL_IMMUNITY) and not an ethereal one.
  //
  // Columns Nvc1..Nvc6 (AbilityMetaData.slk), read against the row's own Ubertip — "Every
  // <DataC1> seconds, a wave of molten rocks is hurled … causing <DataE1> damage to each
  // target and stunning it for <Dur1> seconds. Buildings take <DataD1> times more damage …
  // Lasts 35 seconds.":
  //   DataA "Rock Ring Count"          3     how many rings of rocks a wave throws
  //   DataB "Wave Count"               8     ┐ a wave a second after the press and one every
  //   DataC "Wave Interval"            5     ┘ 5 s after, 40 s in all (VOLCANO)
  //   DataD "Building Damage Factor"   2
  //   DataE "Full Damage Amount"       100
  //   DataF "Half Damage Factor"       0.5   the share past a rock's own full-damage radius
  //   Dur / HeroDur                    2 / 1 the stun (`[BNvc]`, the Thunder Clap stars)
  // The handler used to read DataB — the wave COUNT — as its damage, twelve times a second
  // apart: 96 damage in all where the row says eight waves of 100 (issue #283).
  //
  // `Area1` is how far the outermost rocks fly, not a circle everything in it is hurt in: it is
  // the ROCKS that hurt, each where it lands (VOLCANO). The handler used to hurt the whole circle
  // once a wave, half of it at half damage.
  //
  // None of its ART is in a field an ability's art is usually in, which is why it erupted on
  // bare ground. The cone is a DESTRUCTIBLE, `UnitID1 = Volc` (DestructableData: Volcano.mdl —
  // Birth 5 s, Stand, Death 5 s), and the rocks are the EFFECT OBJECT's missile, `[XNvc]
  // Missileart = VolcanoMissile.mdl` at its own `Missilespeed` 400 and `Missilearc` 0.8, with
  // `Specialart = VolcanoDeath.mdl` the burst it sinks in. The cone is drawn as the field's
  // centre model rather than put down as a destructible: its row stamps no pathing (`pathTex
  // _`) and nothing may attack it (`targType decoration`), so all it would add is a thing to click.
  //
  // It is a CHANNEL (world.ts CHANNELED): `[ANvc] Animnames = stand,channel`.
  ANvc: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const pc = caster.pendingCast;
    api.addSpellField({
      code: def.code, x: ctx.x, y: ctx.y, area: lvl.area || 500,
      damagePerWave: d(lvl, 4, 100),
      waves: Math.max(1, Math.round(d(lvl, 1, 8))),
      interval: d(lvl, 2, 5) || 5, delay: VOLCANO.delay,
      buildingReduction: d(lvl, 3, 2), // a SHARE of the wave, so 2 is the row's "2 times more"
      halfRing: { fullRadius: VOLCANO.full, factor: d(lvl, 5, 0.5) },
      stun: { duration: lvl.duration, heroDuration: lvl.heroDuration, ...fx(def), buffId: STUN_BUFF, level: buffLevel(def, rank) },
      // …and beside the stun, until the next wave, `[BNva]`: the second of its two buffs.
      mark: buffAt(def, 1, rank), armoured: true,
      casterId: caster.id, art: fieldArt(def), loopSound: fieldLoop(def), skipEthereal: true,
      unchanneled: !pc || pc.code !== def.code,
      centerDestructible: lvl.summon, centerSplat: VOLCANO.splat, endArt: def.fxSpecialArt,
      rocks: {
        art: def.fxMissileArt, speed: def.fxMissileSpeed || 400, arc: def.fxMissileArc,
        rings: Math.max(1, Math.round(d(lvl, 0, 3))), perRing: VOLCANO.perRing, gap: VOLCANO.gap,
        full: VOLCANO.full, half: VOLCANO.half, height: VOLCANO.height, rise: VOLCANO.rise,
      },
    });
  },

  // Earthquake (Far Seer, ult) — the ground itself comes apart. Columns Oeq1..Oeq4:
  //   DataA "Effect Delay"                    0.5
  //   DataB "Damage per Second to Buildings"  50    ← BUILDINGS ONLY
  //   DataC "Units Slowed (%)"                0.75  ← and units are only SLOWED
  //   DataD "Final Area"                      250
  // The old code read DataA (the 0.5s delay) as the slow fraction and split DataB across
  // everything in the circle, so it hurt units it should not touch and slowed them by half
  // instead of three quarters.
  //
  // Art + sound are on the effect object: `[AOeq] EfctID1 = XOeq`, `[XOeq] Effectart =
  // …\Orc\EarthQuake\EarthQuakeTarget.mdl`, `Effectsoundlooped = EarthquakeLoop`. The
  // ability row names neither, which is why the quake was silent, still and invisible. The
  // slowed unit wears `[BOeq] Targetart` (StasisTotemTarget, overhead) through fx(def).
  AOeq: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    // The FIELD runs `Dur1` (25) — the Ubertip's "Lasts <AOeq,Dur1> seconds", and the length
    // of the channel that holds the Far Seer. `HeroDur1` (20) is what a hero duration always
    // is: how long the effect lasts ON a hero, so it is the SLOW's, through `dur`. Reading it
    // as the field's length cost the quake five of its twenty-five waves (1000 building
    // damage for 1250) while the channel went on for all twenty-five (issue #289).
    const total = lvl.duration || 25;
    const area = lvl.area || 250;
    api.addSpellField({
      code: def.code, x: ctx.x, y: ctx.y, area,
      damagePerWave: d(lvl, 1, 50), buildingsOnly: true,
      waves: Math.max(6, Math.round(total)), interval: 1, delay: d(lvl, 0, 0.5),
      casterId: caster.id, art: "", loopSound: fieldLoop(def),
      // ONE EarthQuakeTarget over the whole circle, not a shard per wave: its model is sized
      // for the circle and is Birth, a 9 s Stand and Death — held for the field's own life.
      centerArt: fieldArt(def),
      shake: true,
      // The ground slows whatever stands on it NOW, a wave at a time: friend and foe alike, for the
      // row names no side, and for a second after it stops shaking (the 1.30.4 client,
      // tools/abilities-lab A 33). It used to be laid once, at the press, on the enemies there then.
      slow: { group: "quake", value: d(lvl, 2, 0.75), ...fx(def) },
    });
  },

  // --- self buffs / channels ---

  // Bladestorm (Blademaster, ult) — "Causes a bladestorm of destructive force around the
  // Blademaster, rendering him immune to magic and dealing <AOww,DataA1> damage per second to
  // nearby enemy land units. |nLasts <AOww,Dur1> seconds." (OrcAbilityStrings.txt). 1.30.4's
  // row: DataA1 = 110, Dur1 = 7, Area1 = 200, Cost1 = 200, Cool1 = 180, targs1 =
  // `ground,structure,debris,enemy,neutral` — no `air`, which is the "land units".
  //
  // It lasts `Dur1` and NOT `dur()`'s hero duration, although the caster is a hero and
  // HeroDur1 reads 5: the tooltip is Blizzard's own statement of which column the engine
  // reads, and it quotes Dur1 — where Metamorphosis, the one self-cast whose hero column IS
  // its length, quotes `<AEme,HeroDur1>`.
  //
  // Three halves beside the damage, all from the classic.battle.net Blademaster page's notes:
  //   • "not invulnerable while casting Bladestorm, but has Spell Immunity" — the timed
  //     `magicImmune` the Anti-magic Potion rides, under BOww;
  //   • "can still attack while casting Bladestorm, but Critical Strike is disabled" — the
  //     BLADESTORM_GROUP buff is what rollCriticalStrike asks;
  //   • "Does not damage Ethereal units" — `skipEthereal` on the field.
  // DataA is damage per SECOND and lands in BLADESTORM_BITES helpings of it, so a life bar runs down.
  // The storm is AROUND the Blademaster, so the field walks with him (`followCaster`): cast
  // at his feet and left there, it went on cutting the ground he had long since walked off.
  AOww: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    const total = lvl.duration || 7;
    api.applyBuff(caster, { kind: "magicImmune", group: BLADESTORM_GROUP, timeLeft: total, sourceId: caster.id, undispellable: true, ...fx(def) });
    api.addSpellField({
      code: def.code, x: caster.x, y: caster.y, area: lvl.area || 200,
      damagePerWave: d(lvl, 0, 110) / BLADESTORM_BITES, waves: Math.max(1, Math.round(total * BLADESTORM_BITES)), interval: 1 / BLADESTORM_BITES,
      casterId: caster.id, art: def.casterArt || def.specialArt,
      followCaster: true, skipEthereal: true,
    });
  },

  // Immolation (Demon Hunter) — a TOGGLE, not a cast: pressing it lights the Demon Hunter
  // and he burns until he (or an empty mana bar) puts it out. Columns Eim1..Eim3:
  //   DataA "Damage per Interval"   10/15/20   every `Dur1` = 1 second
  //   DataB "Mana Drained per Second" 7
  //   DataC "Buffer Mana Required"    10       below this it snuffs itself out
  // plus `Cost1` = 25 to light it (deactivating is free — `Unorder = unimmolation`).
  // The burn itself lives in world.ts tickImmolation, because it has to keep up with a
  // caster who is walking; all this does is flip the switch.
  AEim: (api, caster) => api.toggleImmolation(caster),

  // Locust Swarm (Crypt Lord, ult) — the swarm is not an effect, it is TWENTY UNITS. The
  // ability's columns say so (Uls1..Uls5 + `UnitID1 = uloc`, the Locust):
  //   DataA "Number of Swarm Units"          20
  //   DataB "Unit Release Interval (s)"      0.2
  //   DataC "Max Swarm Units Per Target"     7
  //   DataD "Damage Return Factor"           0.75   (what the Crypt Lord heals back)
  //   DataE "Damage Return Threshold"        20
  // `uloc` is a 65-hp flier with a 12-damage Spells-type attack and the `Aloc` Locust
  // ability — it does the damage with its own weapon, which is why there is no damage
  // column here at all. Modelling it as a nameless damage field (what this was) is why it
  // had "no particles": the locusts ARE the particles.
  //
  //
  // …and twenty units that stand where they were summoned are not a swarm either. What they
  // DO — come out one at a time, bite what is near the Crypt Lord (no more than DataC to a
  // victim), carry DataD of each bite home once they hold DataE, and all fly home at the end —
  // is SimWorld.tickLocustSwarms; this only starts it.
  //
  // The field it registers deals nothing: it holds the swarm's own `Effectsoundlooped =
  // LocustSwarmLoop` for the duration, RIDING the Crypt Lord (the swarm goes where he goes,
  // and it stops with him if he dies).
  AUls: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    const total = lvl.heroDuration || lvl.duration || 30;
    api.startLocustSwarm(caster, def, lvl);
    api.addSpellField({
      code: def.code, x: caster.x, y: caster.y, area: lvl.area || 800,
      damagePerWave: 0, waves: Math.max(1, Math.round(total)), interval: 1,
      casterId: caster.id, art: "", loopSound: fieldLoop(def), followCaster: true,
    });
  },

  // Wind Walk (Blademaster) — vanish after a beat, move faster, and hit the next thing you
  // touch harder. AbilityData.slk AOwk, whose Data columns AbilityMetaData names Owk1/2/3:
  //   DataA "Transition Time"            0.6      — the pause before he actually fades out
  //   DataB "Movement Speed Increase (%)" 0.1/0.4/0.7
  //   DataC "Backstab Damage"             40/70/100
  // The backstab is NOT a standing damage bonus (it used to be modelled as one, which paid
  // out on every swing for the whole 20-50s). Liquipedia: "when the Blademaster attacks a
  // unit to break invisibility, he will deal bonus damage" — it is one blow's worth, so it
  // rides on the invisible buff and world.ts breakInvisibility() hands it to that swing.
  // Both buffs share the "windwalk" group, which is what makes the break end the speed too.
  //
  // THE TWO HALVES ARRIVE AT DIFFERENT TIMES, and that is the whole shape of the ability. The
  // speed goes on at the press (no `delay`) — the transition is a fade, not a cast point, and
  // the hero is already moving through it — while the fade itself, and with it the backstab
  // the fade pays for, land only when DataA has run out (`invisTransition`). Strike inside the
  // window and the blow is an ordinary blow that has given the hero away for nothing.
  AOwk: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    const d0 = lvl.duration || 20;
    const transition = invisTransition(d(lvl, 0, 0.6));
    api.applyBuff(caster, { kind: "haste", group: SELF_INVIS_GROUP.AOwk, timeLeft: d0, sourceId: caster.id, value: d(lvl, 1, 0.5), value2: 0, ...fx(def) });
    api.applyBuff(caster, { kind: "invisible", group: SELF_INVIS_GROUP.AOwk, timeLeft: d0, sourceId: caster.id, value: d(lvl, 2, 40), delay: transition });
  },

  // Call to Arms, the Peasant's own half (`Amil`, order `militia` / `militiaoff`) — the same
  // form toggle as Burrow, between the two units the ability names:
  //   DataA "Normal Form Unit"    hpea   the Peasant
  //   DataB "Alternate Form Unit" hmil   the Militia
  // (DataB, not UnitID1 — see altFormOf for why the column moves between abilities.)
  //
  // The militia is faster, armoured and hits nearly three times as hard (hmil: spd 270, def 4
  // large, dmg 11, against the Peasant's 190 / 0 medium / 4), and every one of those numbers
  // is hmil's own row. What makes it a decision rather than a free upgrade is Dur1 = 45: the
  // form is TIMED, and a militia that survives its 45 seconds turns back into a Peasant
  // wherever it happens to be standing — see tickAltForm.
  //
  // …but the press does NOT morph him. The ability's own Ubertip is an instruction rather than
  // a description — "Run to the nearest Keep, Castle or starting Town Hall to arm the Peasant,
  // converting him into Militia", and the Unubertip says the same of the way back — so both
  // directions are an ERRAND, and the shape changes at the hall's door. See
  // SimWorld.callToArms / tickMilitiaCall; `def` is not needed here because the walk ends in
  // the same `morphToggle` this used to call, run from there.
  Amil: (api, caster) => { api.callToArms(caster); },

  // Call to Arms, the town bell (`Amic`, order `townbellon` / `townbelloff`) — the half a
  // player actually clicks. It converts no one itself: it rings, and every Peasant the hall
  // owns within Area1 = 2000 runs their OWN `Amil`, which is why the militia's numbers and its
  // 45-second clock live in one place rather than being restated here.
  //
  // Toggle direction is read off the field rather than tracked on the hall: if anything nearby
  // is already a militia the bell sends them all back to work, otherwise it calls them up.
  // That matches the button ("Call to Arms" / "Back to Work") without the hall having to
  // remember a state that the militia themselves already carry — and it stays correct when a
  // militia's own timer runs out from under the hall.
  //
  // What the bell hands each of them is the WALK, not the new shape: "Call all nearby Peasants
  // **to the Town Hall** to be converted to Militia" (and the Unubertip the same of the way
  // back). They are called to the hall that rang — `caster.id`, rather than "the nearest",
  // which is what the Peasant's own button means.
  Amic: (api, caster, def) => {
    const lvl = def.levelData[0];
    const militia = api.abilityOf("Amil");
    if (!militia) return;
    const alt = militia.levelData[0]?.dataStr[1] ?? "";
    const near = api.unitsInArea(caster.x, caster.y, lvl.area || 2000)
      .filter((u) => u.owner === caster.owner && u.hp > 0 && u.abilities.some((a) => a.code === "Amil"));
    const anyUp = near.some((u) => u.typeId === alt);
    for (const u of near) {
      if ((u.typeId === alt) === anyUp) api.callToArms(u, caster.id); // only those on the wrong side
    }
  },

  // Burrow (`Abur`, aliases Abu2/Abu3/Abu5) — the Crypt Fiend digs in. It is a FORM TOGGLE,
  // not a state: the ability names both units outright (DataA "Normal Form Unit" = ucry,
  // UnitID1 "Alternate Form Unit" = ucrm) and morphing between them is the entire ability.
  //
  // Everything burrowing DOES is already in `ucrm`: spd "-" so it cannot move, weapsOn 0 so it
  // cannot attack, regenHP 5 against the walking Fiend's 2 — which is the whole reason to
  // burrow — and an abilList that drops Web but keeps Burrow so it can dig out. So there is
  // nothing to write here beyond asking for the swap.
  //
  // The same handler is the mechanism behind Bear Form, Crow Form, Stone Form, Destroyer
  // Form and Submerge — identical columns, different art — and each was switched on beside its
  // own unit, after checking that unit, rather than all at once: every one has a wrinkle of its
  // own (a morph time, a travel form, a price, a landing), and enabling them unexamined would
  // have shipped five half-right abilities instead of one right one.
  Abur: (api, caster, def) => { api.morphToggle(caster, def); },

  // Root / Unroot (`Aroo`, aliases Aro1/Aro2) — an Ancient pulling itself out of the ground,
  // or planting again. One ability, two directions (`Order=root` / `Unorder=unroot`), so it
  // toggles; the command card shows one button that swaps its label with the state.
  //
  // Everything the two states differ by is DERIVED in recomputeStats — the walk speed and the
  // live weapon slot both fall out of `uprooted` — so the handler only has to ask the sim to
  // make the physical transition (free or claim the Ancient's cells). See toggleRoot.
  //
  // Unspent: DataD "Uprooted Defense Type" = 2. It is an INDEX into the game's own defense
  // type ordering, and our ArmorType is a string enum with no such index, so mapping it means
  // establishing what 2 means rather than assuming it lands on Medium because that is the
  // answer I expect. A rooted Ancient is `fort` in UnitBalance and stays `fort` uprooted until
  // that is settled — see AGENTS.md on not inventing a number.
  Aroo: (api, caster) => { api.toggleRoot(caster); },

  // Entangle Gold Mine (`Aent`) — the Tree of Life throws roots around a gold mine so that
  // wisps can climb into it. The only night elf ability with a three-second cast time on a
  // building, and the reason a night elf expansion is a Tree of Life planted at the mine.
  //
  // Nothing here decides WHICH mine: targs1 is `_`, so the ability takes no target at all and
  // the engine's own rule is "the one in range" (Rng1 = 500). Nor does it decide WHAT it
  // makes — the row names that too (UnitID1 = egol). Both live in SimWorld.entangleMine,
  // beside the mine table it has to search.
  Aent: (api, caster, def) => { api.entangleMine(caster, def); },

  // Detonate (`Adtn`) — the Wisp's last act. It blows itself up, and what the blast carries
  // is not damage: it is a DISPEL and a mana burn, which is why five wisps beat a hero army
  // that leans on its buffs and its mana.
  //
  //   DataA1  50   mana drained from every unit in the blast (`Dtn1`)
  //   DataB1  225  damage, to SUMMONED units only (`Dtn2`)
  //   Area1   300  the blast
  //   Rng1    100  the cast range — Detonate is AIMED (see KNOWN_ABILITIES `Adtn`)
  //   targs1  air,ground,ward,invu,vuln,tree — no allegiance flag at all
  //
  // `ctx` is deliberately unread: the click only says where to WALK. The blast itself is
  // "an area around the Wisp" (Ubertip), so it is centred on the caster's position at the
  // moment it goes off, which after the walk is within Rng1 of the point.
  //
  // Two things follow from that target list and both are the ability, not an oversight.
  // There is no `enemy`, so Detonate burns FRIENDLY mana as readily as the enemy's — a wisp
  // popped in your own army's midst empties your own casters. And `invu` is listed, but only
  // for the dispel: "Since Patch 1.25b Detonate no longer drains mana from invulnerable
  // units. The dispelling effect still affects invulnerable units" (Liquipedia, Wisp). Our
  // 1.30.4 is well past that, so the mana burn skips them and the dispel does not.
  //
  // 50 is the 1.30-era figure; it became 40 in 1.32.9, long after the version we are.
  Adtn: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    const area = lvl.area || 300;
    if (def.specialArt) api.emitEffect(def.specialArt, caster.x, caster.y, 0);
    for (const t of api.unitsInArea(caster.x, caster.y, area)) {
      if (t === caster || t.hp <= 0 || t.building) continue;
      api.dispel(t);
      if (!t.invulnerable) api.burnMana(t, d(lvl, 0, 50));
      if (t.isSummon) api.spellDamage(t, d(lvl, 1, 225), caster.id);
      if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    }
    api.killUnit(caster); // "Destroys the Wisp" — the cost, and the whole of the cast
  },

  // Eat Tree (`Aeat`) — an Ancient pulls a tree up and eats it. `DataC1` = 500 hit points
  // over `Dur1` = 30 seconds, which is a HEAL OVER TIME and not a heal: "Eating trees now
  // gives a constant, non-stacking healing effect" (1.03), raised to its present 500/30s in
  // 1.13. Non-stacking is why the buff carries `BuffID1` = Beat as its group — a second tree
  // eaten mid-heal replaces the first rather than doubling the rate.
  //
  // The tree is the cast's real cost: it is destroyed outright and nobody gets its lumber.
  // Aimed at a POINT rather than at a tree handle, because a tree is not a unit in this sim —
  // the nearest one to the click that the Ancient can actually reach is the one it eats.
  // DataA 0.8 and DataB 2.5 have field ids of their own (Eat1/Eat2) and no source that names
  // them, so they stay unspent.
  Aeat: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    // Rng1 is 32 — a tree the Ancient is already touching. Measured from its HULL, which for
    // a 12x12 Ancient of War is most of the reason the number can be that small.
    if (!api.eatTree(caster, ctx.x, ctx.y, (lvl.castRange || 32) + caster.radius)) return;
    const secs = lvl.duration || 30;
    // `Beat` carries no art of its own — the sprite is `Aeat`'s own Specialart, worn at the
    // Ancient's `eattree` attachment point for as long as the heal runs.
    const art = def.specialArt ? [{ path: def.specialArt, attach: def.specialAttach }] : [];
    api.applyBuff(caster, {
      kind: "hot",
      group: lvl.buffs[0] || "Beat", // non-stacking: a second tree replaces the first
      timeLeft: secs,
      sourceId: caster.id,
      value: d(lvl, 2, 500) / secs,
      art: art[0]?.path ?? "",
      fx: art,
      buffId: lvl.buffs[0] || "",
    });
  },

  // Replenish Mana and Life (`Ambt`) — the Moon Well. The cast only says WHO is drinking;
  // the well then spends itself into them over the following seconds at its own rate, so the
  // effect is a state on the caster rather than anything applied here. See tickReplenish for
  // the 2-hp/0.5-mana-per-point split and why it spills between the two.
  Ambt: (api, caster, _def, _rank, ctx) => { api.setReplenishTarget(caster, ctx.targetId); },

  // Shadow Meld (`Ashm`) — the night elf racial: an Archer standing still in the dark simply
  // isn't there. Every night elf ground unit has it, which is what a night elf army does when
  // it wants the map to stop knowing where it is.
  //
  // It is the one invisibility that is a STANCE, not a spell, and that shapes the whole
  // implementation. There is no duration column at all: it holds for as long as its
  // conditions hold. So the buff goes on with timeLeft Infinity and world.ts tickMeld takes
  // it off again when the unit moves or the sun comes up (`meld: true` marks it) — the other
  // breaks (attack, cast) come free through the shared breakInvisibility path.
  //
  // AbilityData.slk Ashm, Data columns named by AbilityMetaData Shm1/2/3 through
  // WorldEditStrings:
  //   DataA "Fade Duration"      1.5   (Sshm, the instant variant, 0.1)
  //   DataB "Day/Night Duration" 2.5
  //   DataC "Action Duration"    0.5
  // Only DataA is spent, as the buff's `delay` — Liquipedia names the 1.5s fade outright and
  // the number agrees. DataB and DataC have names but no source that says what they MEASURE,
  // so they stay unspent rather than guessed at (see tickMeld, and AGENTS.md's "do not invent
  // a number"). Both want a measurement against the real client.
  //
  // Casting is refused by day. That is not decoration: without it the unit would meld, pay
  // the fade, and be stripped by tickMeld on the very next tick. The exception is the 1.31.0
  // Cloak of Shadows, whose `AIhm` row sets the day flag that release added (DataD, `Shm4`) —
  // see SimWorld.meldsByDay, which also lets a night elf's own button work while she wears one.
  Ashm: (api, caster, def, rank) => {
    if (api.isDay() && !api.meldsByDay(caster)) return; // night ability — the button is dead in daylight
    const lvl = def.levelData[rank - 1];
    // Hold position and hold fire. WC3 melds the unit INTO this stance, and it is the reason
    // a melded unit stays melded: left on its own orders it would walk or shoot itself out of
    // hiding within seconds.
    api.holdPosition(caster);
    api.applyBuff(caster, {
      kind: "invisible",
      group: SELF_INVIS_GROUP.Ashm,
      timeLeft: Infinity, // no duration column — the conditions are the duration
      sourceId: caster.id,
      value: 0, // no Backstab Damage: that is Wind Walk's DataC, and Ashm has no equivalent
      delay: invisTransition(d(lvl, 0, 1.5)), // "Fade Duration" — through the one fade rule, like every invisibility
      meld: true,
      ...fx(def),
    });
  },

  // Metamorphosis / Robo-Goblin / Chemical Rage — REAL form swaps, not stat buffs. All
  // three sit in AbilityMetaData's morph family (`Eme1..Eme4` are declared
  // `useSpecific=AEme,…,Abur,…,ANcr,ANrg,…` — the very same columns Burrow uses), so each
  // carries the pair morphToggle already reads:
  //   DataA   "Normal Form Unit"      Edem / Nalc / Ntin
  //   UnitID1 "Alternate Form Unit"   Edmm / Nalm / Nrob
  // and the alternate UNIT is where every "bonus" in the tooltip actually lives, which is
  // why a stat buff could never have got any of them right:
  //   • Edmm (Demon Form) attacks at range 600 with `atkType chaos`, `weapTp msplash` and
  //     750 base life, against the Demon Hunter's 100-range melee normal attack — that is
  //     the tooltip's "a powerful Demon with a ranged attack" in full. On top of it,
  //     `Eme5 "Alternate Form Hit Point Bonus"` = DataE = 500 is the only stat the ability
  //     itself adds, and the tooltip names that too.
  //   • Nrob is `type Mechanical` and carries `ANde` (Demolish) — "rendering him immune to
  //     most forms of stun, most offensive spells" is what being Mechanical MEANS.
  //   • Nalm moves 405 against the Alchemist's 290.
  // Duration comes off HeroDur (see morphToggle): 45s for Metamorphosis, 15 for Chemical
  // Rage, and Robo-Goblin has none at all — it is a toggle you turn off yourself.
  AEme: (api, caster, def, rank) => { api.morphToggle(caster, def, rank); },
  ANrg: (api, caster, def, rank) => { api.morphToggle(caster, def, rank); },
  ANcr: (api, caster, def, rank) => { api.morphToggle(caster, def, rank); },

  // …and the two DRUID forms, which are the same swap with the unit's whole identity in the
  // alternate body rather than in a bonus column:
  //   `[Abrf]` Bear Form   edoc → edcm — 430 life becomes 810 (UnitBalance.slk), and the
  //                        alternate body carries Roar without Rejuvenation, which is why the
  //                        form is a decision rather than an upgrade
  //   `[Arav]` Raven Form  edot → edtm — the Druid of the Talon as a FLYER (the file calls it
  //                        `ravenform`; the tooltips call it Storm Crow Form)
  // Both carry an `Unorder` (`unbearform` / `unravenform`) and `HeroDur1` = 0, so both are
  // toggles the player turns off rather than timed forms — `morphToggle` reads exactly that.
  // The crow's way BACK is the one morph that is not instant: its flags (5) leave out
  // Immediate Landing, so it spends `DataD` "Landing Delay Time" (1 s) coming down and only
  // then becomes a druid, on the ground (world.ts beginLanding).
  Abrf: (api, caster, def, rank) => { api.morphToggle(caster, def, rank); },
  Arav: (api, caster, def, rank) => { api.morphToggle(caster, def, rank); },

  // DESTROYER FORM (`[Aave]`, "Morph into Destroyer") — uobs ⇄ ubsp, the Obsidian Statue
  // breaking out of its stone as a Destroyer. The same swap as the Druid forms, and the row is
  // the one member of the family that sets EVERY morphing flag (`DataB1` = 31), two of which
  // change what the press is:
  //   • Requires Payment — the Destroyer's price over the statue's, 100 gold / 50 lumber / 2
  //     food (morphPriceOf; both wikis print exactly that), refused like a trained unit;
  //   • Permanent — "Once morphed, the Destroyer cannot turn back into an Obsidian Statue"
  //     (Liquipedia, Destroyer), although `ubsp` still lists `Aave` and the row still has its
  //     `Unorder=unsphinxform`.
  // `Cast1` 1 + `Dur1` 1.1 is the statue standing locked through ObsidianStatue.mdx's 2-second
  // "Morph" clip, and `DataC1` 1 ("Altitude Adjustment Duration") the second it then takes to
  // climb to the Destroyer's `moveHeight` of 240 — see morphToggle / shiftAltitude.
  // Gated on `Requires=Rusp` (Destroyer Form, researched at the Slaughterhouse).
  Aave: (api, caster, def, rank) => { api.morphToggle(caster, def, rank); },

  // STONE FORM (`[Astn]`, the Gargoyle, `Requires=Rusf`) — ugar ⇄ ugrm, Destroyer Form the other
  // way up: a FLYER that lands as a statue. The swap is the generic one and most of the ability
  // is the statue's own row: `ugrm` is `movetp foot` / `targType ground` against the Gargoyle's
  // `fly` / `air`, armour 15 against 3 (the "+12" both wikis print), `spd "-"`, no weapon, and
  // `abilList = Astn,ACmi` — the Spell Immunity "the Gargoyle only has in Stone Form"
  // (classic.battle.net, Gargoyle). Four things the row adds, all read in morphToggle:
  //   • GROUND AT ONCE. `DataB1` Morphing Flags = 7 is Uninterruptable + Immediate Landing +
  //     Immediate Take-Off (UnitEditorData [morphFlags]; the zhCN WorldEditStrings word the two
  //     as "morph directly when landing / taking off"), and the morph does happen on the press,
  //     so the Gargoyle is a ground unit from that instant — "the Gargoyle becomes attackable by
  //     ground units as soon as it is activated" and "is immediately considered a ground unit
  //     once Stone Form is activated", which is how it dodges a Batrider's air-only Unstable
  //     Concoction (warcraft.wiki.gg, Gargoyle). It sinks over `DataC1` 0.5 s (Altitude
  //     Adjustment Duration). `DataD1` 0.5 is the Landing Delay Time, the pause a NON-immediate
  //     landing takes before it morphs — Immediate Landing is set, so it is never spent here.
  //   • 8 HIT POINTS A SECOND, everywhere. `DataE1` is `ave5`, "Hit Points Regenerated Per
  //     Second" (zhCN 每秒生命回复, meta scoped to `Aave,Astn`), and the Ubertip quotes it as THE
  //     rate: "a regeneration rate of <Astn,DataE1> hit points per second". Classic.battle.net
  //     prints the statue's regeneration as "Always (8 HP/sec)" against the Gargoyle's "Blight",
  //     so it replaces ugrm's own blight-only 2 rather than adding to it.
  //   • DEBUFFS SHED. "As the Gargoyle gains Spell Immunity, transforming into Stone Form is a
  //     common way to get rid of negative status effects, especially Drunken Haze" (Liquipedia,
  //     Gargoyle) — what a dispel would take, and only what the OTHER side hung on it.
  //   • A COOLDOWN ONLY ON THE WAY IN. `Cool1` = 30, but "Gargoyles can always leave Stone Form,
  //     but they must wait 30 seconds before returning to it a second time" (classic.battle.net)
  //     — see `leavesForm` in data/abilities.ts.
  Astn: (api, caster, def, rank) => { api.morphToggle(caster, def, rank); },

  // DEVOUR MAGIC (`[Advm]`, the Destroyer) — a dispel that FEEDS. Every unit in `Area1` = 200
  // around the point loses its buffs, a summon takes `DataE1` = 160, and the Destroyer is paid
  // for each unit it ate magic off: AbilityMetaData names the columns (WorldEditStrings):
  //   DataA1 50   "Life Per Unit"          DataC1 0   "Life Per Buff"
  //   DataB1 75   "Mana Per Unit"          DataD1 0   "Mana Per Buff"
  //   DataE1 160  "Summoned Unit Damage"   DataF1 1   "Ignore Friendly Buffs"
  // and the tooltip's "Each unit that is devoured of magic gives the Destroyer <DataA1> hit
  // points and <DataB1> mana" is the whole reward — a Destroyer's mana regeneration is −3 a
  // second (UnitBalance `ubsp` regenMana), and this is how it gets any.
  //
  // "Ignore Friendly Buffs" is the 1.17 fix: "Devour Magic no longer gives health or mana when a
  // player devours friendly buffs" (Wowpedia, Destroyer, patch 1.17 — the Destroyer lives on
  // "enemy buffs or allied debuffs"). A friendly buff is one the bearer's own side hung on a unit
  // of the caster's side, read the way worthDispelling reads polarity: by who put it there. They
  // are still EATEN — only the payment skips them. An aura (`timeLeft` Infinity, back next tick)
  // and a Doom or a stun (`survivesDispel`) are nothing to eat and pay nothing either.
  //
  // `Specialart` DispelMagicTarget.mdl plays on each unit devoured, and the magic flies back to
  // the Destroyer as `Missileart` DevourMagicBirthMissile.mdl — one per unit that paid.
  Advm: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const perUnitLife = d(lvl, 0, 50);
    const perUnitMana = d(lvl, 1, 75);
    const perBuffLife = d(lvl, 2, 0);
    const perBuffMana = d(lvl, 3, 0);
    const summonDamage = d(lvl, 4, 160);
    const ignoreFriendly = d(lvl, 5, 1) !== 0;
    let life = 0;
    let mana = 0;
    api.dispelTrees(def, ctx.x, ctx.y, lvl.area || 200);
    for (const t of api.unitsInArea(ctx.x, ctx.y, lvl.area || 200)) {
      if (t.hp <= 0 || !api.admits(def, t)) continue;
      const eaten = t.buffs.filter((b) => {
        if (survivesDispel(b) || !clockedBuff(b)) return false;
        if (!ignoreFriendly || api.hostile(caster, t)) return true;
        // On our side: a buff our side put there is a friendly buff, and pays nothing.
        const src = api.getUnit(b.sourceId);
        return !!src && api.hostile(caster, src);
      });
      const hadAny = t.buffs.some((b) => !survivesDispel(b) && clockedBuff(b));
      if (hadAny) {
        api.dispel(t);
        if (def.specialArt) api.emitEffect(def.specialArt, t.x, t.y, t.id);
      }
      if (t.isSummon) api.spellDamage(t, summonDamage, caster.id);
      if (eaten.length > 0) {
        life += perUnitLife + perBuffLife * eaten.length;
        mana += perUnitMana + perBuffMana * eaten.length;
        if (t !== caster) api.missileBack(t, caster, def);
      }
    }
    if (caster.hp > 0 && life > 0) api.spellHeal(caster, life);
    if (mana > 0) caster.mana = Math.min(caster.maxMana, caster.mana + mana);
  },

  // ABSORB MANA (`[Aabs]`, the Destroyer) — "Takes all mana from one of your units and gives it
  // to the Destroyer." `targs1` = player,vuln,invu: one of YOUR units (targetAllowed answers
  // anyone else with `Targetowned`), from `Rng1` = 900, for no mana and no cooldown. The columns
  // are `DataA1` "Maximum Life Absorbed" = 0 and `DataB1` "Maximum Mana Absorbed" = 99999 — so
  // all of it, and none of the life. But never more than the Destroyer has ROOM for: 50 short of
  // full, it takes 50 and the unit keeps the rest (the developer's observation of the real client).
  // `AbsorbManaBirthMissile.mdl` flies back from the unit drained (MISSILE_COMES_BACK).
  Aabs: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || t === caster || t.hp <= 0) return;
    const lvl = def.levelData[rank - 1];
    const mana = api.burnMana(t, Math.min(d(lvl, 1, 99999), caster.maxMana - caster.mana)); // burnMana floors at 0
    const life = Math.min(Math.max(0, t.hp - 1), d(lvl, 0, 0));
    if (life > 0) {
      t.hp -= life;
      api.spellHeal(caster, life);
    }
    caster.mana += mana;
    if (mana > 0 || life > 0) api.missileBack(t, caster, def);
  },

  // Frost Armor (Lich; the creeps' `ACfa`/`ACf2`/`ACfu` on the same two codes) — "The shield
  // adds <AUfu,DataB1> armor and slows melee units that attack it for <AUfu,Dur1> seconds.
  // Lasts <AUfu,DataA1> seconds." (UndeadAbilityStrings [AUfu] Ubertip). So the row's TWO
  // clocks are not where a buff's usually are: AbilityMetaData `Ufa1` "Armor Duration" is
  // `DataA` (45 at every rank) and `Ufa2` "Armor Bonus" `DataB` (3/5/7), while `Dur`/`HeroDur`
  // (4, the creeps' 5) is the length of the SLOW an attacker takes — read as the armour's it
  // dropped the shield after four seconds (issue #284). The slow itself is laid at the blow
  // (world.ts `applyFrostArmorChill`), off the ability and rank the shield remembers here.
  AUfu: frostArmor,
  // The same spell without the autocast toggle: `[AUfa]`, and the code behind the creeps' `ACfa`.
  AUfa: frostArmor,

  // Far Sight (Far Seer) — "Reveals the area of the map that it is cast upon for <AOfs,Dur1>
  // seconds. Also reveals invisible units." (OrcAbilityStrings [AOfs]). Area1 is the radius
  // per level and Dur1 the clock; the row names no Casterart, so nothing rides the Far Seer.
  AOfs: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    revealPlace(api, caster.owner, caster.team, ctx.x, ctx.y, lvl.area || 900, dur(lvl, caster) || 8);
  },

  // Mana Shield (Naga Sea Witch `ANms`, the creeps' `ACmf`) — a TOGGLE that soaks damage with
  // mana until it is pressed again (`CanDeactivateManaShield=1`) or the mana is gone. DataA is
  // damage per point of mana and DataB the share of a blow (SimWorld.absorbWithManaShield).
  ANms: (api, caster, def, rank) => {
    if (caster.buffs.some((b) => b.kind === "manaShield")) {
      caster.buffs = caster.buffs.filter((b) => b.kind !== "manaShield");
      return;
    }
    const lvl = def.levelData[rank - 1];
    api.applyBuff(caster, { kind: "manaShield", group: "manashield", timeLeft: Infinity, sourceId: caster.id, value: d(lvl, 0, 1) || 1, value2: d(lvl, 1, 1), ...fx(def) });
  },

  // Blink (Warden / Demon Hunter's Illidan) — teleport toward the target point,
  // capped at the ability's max range (dataA).
  AEbl: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const maxR = d(lvl, 0, 1000);
    const dx = ctx.x - caster.x;
    const dy = ctx.y - caster.y;
    const dist = Math.hypot(dx, dy) || 1;
    const r = Math.min(dist, maxR);
    // Both models, and the AbilityFunc row says outright which end each belongs to:
    //     // Art to play at the new coordinate
    //     Areaeffectart = …\NightElf\Blink\BlinkTarget.mdl
    //     // Art to leave behind at old coordinate
    //     Specialart    = …\NightElf\Blink\BlinkCaster.mdl
    // Neither is TargetArt or Casterart — both of those are empty on `[AEbl]`, which is why
    // Blink used to teleport with no smoke at either end (and, with no model to resolve a
    // WAV off, in silence: BlinkBirth1.wav / BlinkArrival1.wav live beside them).
    //
    // Only the ARRIVAL is emitted here. The departure plume is the Warden's own gesture and
    // already went up at the start of the wind-up, where she still stood (world.ts
    // CAST_START_ART) — it is art to leave BEHIND, so it is left behind unattached and this
    // teleport walks out of it.
    api.teleport(caster, caster.x + (dx / dist) * r, caster.y + (dy / dist) * r);
    // …and arrives FACING the way it blinked, as in the original: the hop is a heading, so the
    // Warden (or a Hero with Kelen's Dagger, which is this handler too) lands looking where she
    // went rather than wherever she stood. Aimed and drawn facing both, at once (docs/turning.md:
    // `facing` is what walks and swings wait on, `bodyFacing` what is drawn). A blink onto her
    // own feet has no heading and leaves her as she was.
    if (Math.hypot(dx, dy) > 1) {
      caster.facing = caster.desiredFacing = Math.atan2(dy, dx);
      snapBody(caster);
    }
    if (def.areaArt) api.emitEffect(def.areaArt, caster.x, caster.y, 0);
  },

  // Mass Teleport (Archmage, ult) — gather the player's nearby units and warp them to a
  // friendly unit or structure, after the ability's own casting delay.
  //
  // Cast on a friendly UNIT or structure, and everyone lands around IT — `Area1` is the
  // radius around the CASTER that comes along, not a destination circle (see KNOWN_ABILITIES
  // for the tooltip that says so).
  //
  // Nothing else here: this is the Scroll of Town Portal's mechanism with different numbers,
  // so it hands straight over to the world rather than keeping a second copy of the party
  // rule and the art (SimWorld.massTeleport says how the two differ).
  AHmt: (api, caster, def, _rank, ctx) => {
    const dest = api.getUnit(ctx.targetId);
    if (!dest) return;
    api.massTeleport(caster, def, dest);
  },

  // Big Bad Voodoo (Shadow Hunter, ult) — a CHANNEL (`Animnames = stand,channel`), and that
  // is the whole balance of it: the Shadow Hunter himself is not protected and has to stand
  // in his own circle for the full `Dur1` = 30 seconds. Move him, stun him or kill him and
  // the ritual breaks — and every ally loses the invulnerability the same instant, which is
  // why the buff is refreshed on a short leash from the caster's tick (world.ts tickVoodoo)
  // instead of being handed out once for 30 seconds.
  //
  // Two buffs, and neither is on the ability: `[BOvd] Targetart = …\Orc\Voodoo\
  // VoodooAuraTarget.mdl` (overhead, on each protected ally) and `[BOvc] Targetart =
  // …\Voodoo\VoodooAura.mdl` (the ring on the ground under the Shadow Hunter).
  AOvd: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    api.voodoo(caster, def, rank);
    if (def.buffFx.length) api.emitEffect(def.buffArt, caster.x, caster.y, caster.id, lvl.duration || 30);
  },

  /**
   * Unsummon (`Auns`) — the Acolyte takes one of its own buildings back.
   *
   * "Converts buildings back into resources, recovering 50% of construction costs"
   * (classic.battle.net/war3/undead/units/acolyte.shtml), and the row says the same: DataA
   * "Salvage Cost Ratio" = **0.5**, DataB "Accumulation Step" = **50**. It is the mirror of
   * summoning and it is why an Undead player can re-shape a base rather than living with it —
   * a Ziggurat put down in the wrong place is half its gold back, not a total loss.
   *
   * The row carries NO duration (`Dur1` and `Cast1` are both 0), so the building goes at once
   * here rather than collapsing over a few seconds as the real client shows. What the step of
   * 50 measures is unrecorded — the granularity the salvage trickles in at is the obvious
   * reading, and a trickle needs the duration the row does not give — so it is applied as the
   * roundING of the payout and flagged in docs/undead.md rather than guessed at.
   */
  Auns: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    api.unsummonBuilding(caster, t, d(lvl, 0, 0.5), d(lvl, 1, 50));
  },

  // --- drains / sacrifices ---

  // Siphon Mana / Life Drain (Blood Mage / Dark Ranger) — drain an ENEMY (a damage-over-time
  // on it, an equal heal-over-time on the caster), or feed an ALLY out of the caster's own.
  AHdr: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    const d0 = lvl.duration || 6;
    // WHICH SIDE the target is on picks the columns, because the row is two spells in one.
    // `Ndr1`/`Ndr2` (DataA/DataB) are "Hit Points Drained" / "Mana Points Drained" — what an
    // enemy loses to the caster — and `Ndr4`/`Ndr5` (DataD/DataE) are "Life Transferred Per
    // Second" / "Mana Transferred Per Second" — what the caster GIVES an ally (WorldEditStrings
    // WESTRING_AEVAL_NDR1..5). The Ubertip says both halves in one sentence: "Drains
    // <AHdr,DataB1> mana per second from an enemy, or transfers <AHdr,DataE1> mana per second to
    // an ally." — 15 taken, 30 given, at rank 1. So an ally's bar is FILLED, never drained.
    const give = t !== caster && api.ally(caster, t);
    const from = give ? caster : t; // whose pool the transfer is paid out of
    const to = give ? t : caster;
    // What the drain MOVES decides everything it looks like: the Dark Ranger's Drain is a life
    // drain, the Blood Mage's Siphon Mana a mana one, and an ability that sets both is the
    // combined drain. `flavour` indexes all three of the ability's art lists in that order.
    const lifeRate = d(lvl, give ? 3 : 0, 0);
    const manaRate = d(lvl, give ? 4 : 1, 0);
    const flavour = lifeRate > 0 && manaRate > 0 ? 0 : manaRate > 0 ? 2 : 1; // both | life | mana
    // Nine buffs, and the FIRST one is the wrong one for everybody: `BuffID1 =
    // Bdcb,Bdcl,Bdcm, Bdtb,Bdtl,Bdtm, Bdbb,Bdbl,Bdbm` is caster-trio, target-trio, then the
    // info-card icons — each trio ordered both/life/mana. So the role picks the trio and the
    // flavour picks within it: the victim of a Siphon Mana wears ManaDrainTarget, its caster
    // ManaDrainCaster, and neither wears the green DrainCaster art that buffid1 alone gives
    // (which is what put a life drain's swirl on a mana drain's victim).
    const casterFx = wornAs(api, DRAIN_BUFFS.caster[flavour]);
    const targetFx = wornAs(api, DRAIN_BUFFS.target[flavour]);
    // A drain TRANSFERS: what leaves `from` arrives in `to`, for the same seconds. Life is a
    // damage-over-time paired with a heal-over-time; mana is the same shape with the mana-regen
    // buff, negative on the giver. The pair carries the RATES; the moving is the world's
    // (`SimWorld.drainTransfer`), which pays the receiving end only what actually left the
    // other — nothing off a Footman with no mana, nothing onto an ally already full — and ends
    // a mana drain once there is nothing left to move (issue #357). The ART stays with the role either way —
    // the caster wears the caster's model and the target the target's, whichever way it flows.
    // A hostile row that names neither (a custom ability with no data) falls back to a small
    // life drain rather than doing nothing at all; an ally's zero is a real zero (the Dark
    // Ranger's `DataD` is 0 at every rank, so her Drain gives a friend nothing).
    const life = lifeRate || (give || manaRate > 0 ? 0 : 15);
    const fxOf = (u: SimUnit, withArt: boolean): { art: string; fx: BuffFx[]; buffId: string } => {
      const f = u === caster ? casterFx : targetFx;
      return withArt ? f : { ...f, art: "", fx: [] };
    };
    if (life > 0) {
      api.applyBuff(from, { kind: "dot", group: DRAIN_GROUP, timeLeft: d0, sourceId: caster.id, value: life, ...fxOf(from, true) });
      api.applyBuff(to, { kind: "hot", group: DRAIN_GROUP, timeLeft: d0, sourceId: caster.id, value: life, ...fxOf(to, true) });
    }
    if (manaRate > 0) {
      // One set of models, not two: when a drain takes both, the life half above is already
      // wearing the art.
      api.applyBuff(from, { kind: "manaRegen", group: DRAIN_GROUP, timeLeft: d0, sourceId: caster.id, value: -manaRate, ...fxOf(from, life <= 0) });
      api.applyBuff(to, { kind: "manaRegen", group: DRAIN_GROUP, timeLeft: d0, sourceId: caster.id, value: manaRate, ...fxOf(to, life <= 0) });
    }
    // The tether: the beam holds between caster and victim for the whole drain, its texture
    // crawling BACK toward the caster (TexCoordScale is negative on all three drain rows).
    // `LightningEffect=DRAB,DRAL,DRAM` is the same both/life/mana order. Tagged with the
    // caster, because a drain is CHANNELLED and an interrupted channel must cut its beam
    // (world.ts tickDrains) rather than leave it hanging for the rest of the duration.
    api.emitLightning(def.lightning[flavour] ?? def.lightning[0] ?? "", caster, t, d0, 0, drainTag(caster.id));
  },

  // Phase Shift (`Apsh`, the Faerie Dragon's) — the caster shifts out of existence for `Dur1`:
  // untouchable, and doing nothing itself, wearing `[Apsh] Specialart =
  // …\FaerieDragonInvis\FaerieDragon_Invis.mdl`. Pressed by hand (DotA's Puck), or by the blow
  // that has just landed while its autocast is on (SimWorld.tickStruckShifts).
  //
  // Off the developer's recording of the original (2026-12-26), a dragon struck twice: the BODY is
  // gone at once and only her bar is left over the sparkle (RtsController.ghostTarget), and as she
  // comes back the same burst goes off once more — on the SPOT, left behind when she flies on.
  Apsh: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    const d0 = lvl.duration || 0.75;
    if (def.specialArt) api.emitEffect(def.specialArt, caster.x, caster.y, caster.id, d0, def.specialAttach);
    if (def.specialArt) api.emitEffect(def.specialArt, caster.x, caster.y, 0, 0, undefined, { delay: d0, z: caster.flyHeight });
    api.applyBuff(caster, { kind: "invuln", group: PHASE_SHIFT_GROUP, timeLeft: d0, sourceId: caster.id });
    api.applyBuff(caster, { kind: "stun", group: PHASE_SHIFT_GROUP, timeLeft: d0, sourceId: caster.id });
  },

  // Magic Leash / Aerial Shackles (`Amls`) — a CHANNEL that holds its target where it is: it
  // can neither move nor attack for as long as the caster keeps it up (`Dur1`/`HeroDur1`), and
  // takes `mls1` (DataA) "Damage per Second" all the while. The stock row is the Dragonhawk
  // Rider's, aimed at flyers; a custom map points it at the ground too — DotA's Shackles,
  // Fiend's Grip and Dismember are all this row with their own numbers, and their triggers add
  // the rest off the spell events. Built like a drain (world.ts tickDrains): its hold, its
  // damage and its `LightningEffect` (`LEAS`, the leash) all live on the channel, so stopping
  // the caster lets the target go at once.
  Amls: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = def.levelData[rank - 1];
    const d0 = dur(lvl, t) || lvl.duration || 5;
    api.applyBuff(t, { kind: "stun", group: DRAIN_GROUP, timeLeft: d0, sourceId: caster.id, ...shackleFx(api, def, lvl, t) });
    const dps = d(lvl, 0, 0);
    if (dps > 0) api.applyBuff(t, { kind: "dot", group: DRAIN_GROUP, timeLeft: d0, sourceId: caster.id, value: dps, buffId: lvl.buffs[1] || undefined });
    mark(api, caster, "Bmlc", d0, caster.id); // "Aerial Shackles (Caster)": the rider holds the other end
    api.emitLightning(def.lightning[0] ?? "LEAS", caster, t, d0, 0, drainTag(caster.id));
  },

  // Death Pact (Death Knight) — sacrifice a friendly non-hero unit and take its life.
  // `Udp2 "Life Converted to Life"` (DataB) is 1 / 2 / 3 by rank — the Ubertip's "giving
  // <AUdp,DataB1,%>% of its hit points", and classic.battle.net's Death Knight page: "100% /
  // 200% / 300% conversion". The rank used to be ignored, so every rank healed 100%
  // (issue #287).
  //
  // WHICH hit points: what the sacrifice has LEFT, not its maximum (issue #367, the
  // developer's call off the client — the tooltip and the classic page both say only "its
  // hit points"). A hurt Ghoul is worth less than a whole one, and Dark Ritual beside it
  // reads the same `Udp` column group the same way, so the two change together.
  AUdp: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.ally(caster, t) || t.isHero) return;
    const lvl = def.levelData[rank - 1];
    api.spellHeal(caster, Math.max(0, t.hp) * d(lvl, 1, 1));
    // One model per end of the pact, as UndeadAbilityFunc [AUdp] names them:
    //   Casterart = …\Undead\DeathPact\DeathPactCaster.mdl   the life arriving, on the Death Knight
    //   Targetart = …\Undead\DeathPact\DeathPactTarget.mdl   the sacrifice, at its `origin`
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id, 0, def.targetAttach);
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id, 0, def.casterAttach);
    api.killUnit(t);
  },

  // Dark Ritual (Lich) — sacrifice a friendly non-hero unit for mana (dataA of its
  // hit points).
  AUdr: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.ally(caster, t) || t.isHero) return;
    const lvl = def.levelData[rank - 1];
    // `Udp1 "Life Converted to Mana"` — a FRACTION of the life the sacrifice has LEFT
    // (0.33/0.66/1; issue #367, as Death Pact above), which is why the Lich wants a
    // full-health Ghoul and not a hurt one.
    caster.mana = Math.min(caster.maxMana, caster.mana + Math.max(0, t.hp) * d(lvl, 0, 0.33));
    // Two models, one per end of the ritual, and the row names them plainly:
    //   Casterart = …\Undead\DarkRitual\DarkRitualCaster.mdl   the mana arriving
    //   Targetart = …\Undead\DarkRitual\DarkRitualTarget.mdl   the sacrifice going out
    // The target's is the one carrying the sound (DarkRitualTarget1.wav) — playing only the
    // caster's, as this did, left the spell both half-drawn and silent.
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id);
    api.killUnit(t);
  },

  // === the Banshee ========================================================================
  // Three rows on `uban` (`abilList = Aam2,Acrs,Aps2,Aiun`), and two of them are gated on the
  // Temple of the Damned's Banshee Training: `[Aam2] Requires=Ruba` and `[Aps2] Requires=Ruba`
  // with `Requiresamount=2`, so the shell comes with Adept and Possession with Master.
  //
  // Curse (`Acrs`) — the enemy it lands on starts MISSING. Autocast, and on by default
  // (`[uban] auto = Acrs`), which is why a Banshee walked into a fight curses without being
  // told. One column and one duration pair:
  //   DataA "Chance to Miss (%)"  0.33      Dur1 120 / HeroDur1 60      Rng1 700
  // Not a slow and not a damage cut — the blow is rolled and thrown away, which is exactly
  // what the `miss` buff already means for Drunken Haze, so it is the same buff.
  Acrs: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = lv(def, rank);
    api.applyBuff(t, { kind: "miss", group: "curse", timeLeft: dur(lvl, t) || 120, sourceId: caster.id, value: d(lvl, 0, 0.33), ...fx(def) });
  },

  // Anti-magic Shell (`Aams`) — a POOL, not a duration: "Creates a barrier that stops
  // <Aam2,DataC1> points of spell damage from affecting a target unit." The 90 seconds is only
  // how long the barrier is offered for; what ends it in a real fight is spending it. That is
  // the `spellAbsorb` buff, drained at SimWorld's own spell-damage seam.
  //
  //   DataC "Max Damage Absorbed"  300      Dur1 90      Rng1 500      targs1 …,friend,self
  //
  // `Aam2` is the TFT row the Banshee carries. The two older rows on this same code
  // (`Aams`, `ACam`: Reign of Chaos, and every custom map's and campaign's Banshee) read DataC
  // "Shield Life" = 0 and are the other shell: "Creates a barrier that stops spells from
  // affecting a target unit", and `[Bams]` "it cannot be targeted by spells. It can be
  // dispelled." That is spell immunity for `Dur1` (90 s), the Anti-magic Potion's own buff kind
  // (`Aami`, whose row wears the same `Bams`) — friendly spells and their exceptions included.
  Aams: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId) ?? caster;
    const lvl = lv(def, rank);
    const pool = d(lvl, 2, 0);
    if (pool <= 0) {
      api.applyBuff(t, { kind: "magicImmune", group: "antimagic", timeLeft: dur(lvl, t) || 90, sourceId: caster.id, ...fx(def) });
      return;
    }
    api.applyBuff(t, { kind: "spellAbsorb", group: "antimagic", timeLeft: dur(lvl, t) || 90, sourceId: caster.id, value: pool, ...wornAs(api, buffAt(def, 1, rank)) }); // `Bams,Bam2`: the shell that absorbs is the second
  },

  // Possession (`Aps2`) — the ultimate, and the only spell in the game that spends the CASTER.
  // Its tooltip is the whole specification: "Stuns a target unit and the Banshee for
  // <Aps2,Dur1> seconds, during which the Banshee takes extra damage from attacks. She then
  // displaces the soul of the enemy, giving you permanent control of it, but destroying the
  // caster's body. Possession cannot be used on flying units, Heroes, or creeps above level
  // <Aps2,DataA1>."
  //
  //   DataA "Max Creep Level"      5       ← the level cap, below
  //   DataB "Damage Multiplier"    1.66    ← what she takes while she is doing it
  //   Dur1                         4.5     Rng1 350     targs1 ground,nonhero,enemy,organic
  //
  //   DataC "Target Is Invulnerable"  1    DataD "Target Is Magic Immune"  1
  //   BuffID1 = Bpos,Bpoc          ← the victim's row, then "Buff for looping caster art"
  //
  // `ground` and `nonhero` in the flags already refuse a flier and a hero, so only the creep
  // cap needs saying here.
  //
  // The comments column calls it "Possession (Channeling)", and that is what the 1.30.4 client
  // does (measured 2026-12-14 with a trigger log and a screen recording): the Banshee is not
  // stunned, she HOLDS the cast — her order stays `possession`, her channel clip loops, and a
  // Stop, an order or a stun ends it there and then, with both buffs gone and the mana spent.
  // The two rows of art are up for the whole hold, one over each head:
  //
  //     [Bpos] Targetart = PossessionTarget.mdl   Targetattach = overhead
  //     [Bpoc] Targetart = PossessionCaster.mdl   Targetattach = overhead
  //
  // and NO missile flies at the cast: `Missileart` is her soul leaving at the end of it, which
  // is the world's half (api.possess → SimWorld.possessions), because the answer depends on
  // whether both bodies are still standing when it arrives.
  Aps2: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || api.popIllusion(t)) return;
    const lvl = lv(def, rank);
    const cap = d(lvl, 0, 5);
    if (t.isHero || (t.isCreep && t.level > cap)) return;
    const hold = lvl.duration || 4.5;
    const own = { group: POSSESSION_GROUP, timeLeft: hold, sourceId: caster.id };
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    api.applyBuff(t, { kind: "stun", ...own, ...fx(def) });
    // Out of everybody's reach while it lasts: 50 chaos and 50 magic damage both did nothing to
    // the body in the measurement above.
    // It is the world's to take off — when her soul has LANDED, or the moment she dies or is
    // stopped (SimWorld.tickPossessions) — so its own clock runs a second past the hold and can
    // never be what lets a blow in between the two.
    const ward = { ...own, group: POSSESSION_WARD_GROUP, timeLeft: hold + 1 };
    if (d(lvl, 2, 1) > 0) api.applyBuff(t, { kind: "invuln", ...ward });
    if (d(lvl, 3, 1) > 0) api.applyBuff(t, { kind: "magicImmune", ...ward });
    // DataB is a MULTIPLIER (1.66×), and `vuln` is the fraction of EXTRA damage taken — so it
    // is the multiplier minus one, the same reading Berserk's +50% gets. This is what makes
    // killing her inside the channel the counterplay it is meant to be. It is also the buff
    // that wears HER art: the second of the two rows, never `fx(def)`, which is the victim's.
    const casterRow = lvl.buffs[1] ?? "Bpoc";
    const casterFx = api.buffFxOf(casterRow);
    api.applyBuff(caster, { kind: "vuln", ...own, value: Math.max(0, d(lvl, 1, 1.66) - 1), art: casterFx[0]?.path ?? "", fx: casterFx, buffId: casterRow });
    api.possess(caster.id, t.id, hold, def);
  },

  // Charm (Dark Ranger, ult) — take control of a non-hero enemy of level ≤ dataA. The level cap is a
  // CREEP's, and `targetError` keeps it (creepLevel): a player's Frost Wyrm and a Mountain Giant with
  // no skin, both level 6, are charmed ("Everything about Charm", 2:10, 10:28).
  ANch: takeControl,

  // Transmute (Alchemist, ult) — melt a non-hero target down for gold. Its whole effect is a
  // transaction, and both halves are the row's own numbers.
  ANtm: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    // Summons are refused at the order (TARGET_RULES); asked again here
    // because the bottle is in the air for a while and a script's order skips the button.
    // An ILLUSION is not refused — the refusal would say which one is the copy — and melts for
    // nothing ("Everything about Transmute", 2:28).
    if (!t || t.isHero || t.building || (t.isSummon && !t.isIllusion)) return;
    const lvl = def.levelData[rank - 1];
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    // The two `unreal` columns this row carries are the price it pays for the body:
    //   Ntm1 (DataA) = 1.25   × the victim's GOLD cost
    //   Ntm2 (DataB) = 0      × its lumber cost
    // (Ntm3 = 5 is the creep level it refuses above — enforced at the order, see
    // TARGET_RULES, sim/targetRules.ts.) The World Editor's own names for these live
    // in strings the install does not ship, so the reading is checked against the numbers
    // players quote instead, and they are `goldcost × 1.25` rounded to the point: a Footman
    // (135) pays 169, a Rifleman (205) 256, a Knight (245) 306.
    api.transmute(t, caster, t.isIllusion ? 0 : d(lvl, 0, 1.25), t.isIllusion ? 0 : d(lvl, 1, 0));
  },

  // --- summons ---

  // Feral Spirit (Far Seer) — dismiss the caster's existing wolves (with an unsummon poof),
  // then raise a fresh pack of dataB (2) Spirit Wolves beside him. count:0 → summonSpell reads
  // the count from the ability's dataB.
  AOsf: (api, caster, def, rank) => {
    const wolfTypes = def.levelData.map((l) => l.summon).filter(Boolean);
    api.dismissSummons(caster, wolfTypes);
    summonSpell(api, caster, def, rank, { count: 0, atPoint: false });
  },
  // Force of Nature (Keeper) — it does not conjure treants out of the air, it turns TREES
  // into them, and its own `targs1` says so: the single flag `tree`. `Efn1 "Number of
  // Summoned Units"` = 2/3/4 is the cap and `Area1` = 150/225/300 the circle it looks in;
  // each Treant stands in the hole its own tree left, so a Keeper cutting a Force of Nature
  // out of a treeline opens a path through it. Summoning them off `dataB` at the click
  // (what summonSpell did) both made the wrong number and left the grove standing.
  AEfn: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    if (!lvl.summon) return;
    const art = summonArt(def);
    const life = summonLife(lvl);
    // One a tree, and all of them at the point he pressed, not where their trees stood: the first
    // on it and the rest around it (tools/abilities-lab A 52, 53, H 1752).
    for (const _tree of api.fellTrees(ctx.x, ctx.y, lvl.area || 150, Math.max(1, d(lvl, 0, 2)))) {
      api.requestSummon(lvl.summon, ctx.x, ctx.y, (3 * Math.PI) / 2, caster.owner, caster.team, life, caster.id, art, true);
    }
  },
  // Carrion Beetles (Crypt Lord) — `targs1 = dead`: the ability eats a CORPSE. Pressing it
  // takes no aiming at all; the Crypt Lord finds the nearest body inside `Rng1` = 900 and a
  // beetle climbs out of it. Shape A (see summonFromCorpse for the family and its columns);
  // beetles carry no `Dur1`, and "Beetles are permanent until killed" (Ubertip) is what that
  // zero means.
  AUcb: (api, caster, def, rank) => summonFromCorpse(api, caster, def, rank),
  // Raise Dead (Necromancer) — the family's plainest member and the one it is named after:
  // `Rai1` = 2 skeleton warriors (`uske`) out of one body, for `Dur1` = 45 seconds. Autocast,
  // and OFF by default — `Units\UnitAbilities.slk` gives `unec` `abilList = Acri,Arai,Auhf,
  // Aiun` with `auto = _`, so a Necromancer raises nothing until the player turns it on.
  // `ACrd` is the creep copy (40s) and `AIrd` the Rod of Necromancy (65s); all three share
  // this code, so all three arrive here with their own numbers.
  Arai: (api, caster, def, rank) => summonFromCorpse(api, caster, def, rank),
  // Spirit of Vengeance — the AVATAR of Vengeance's own ability, not the Warden's ultimate
  // that made the Avatar (`AEsv`, above). "Raises an invulnerable feral spirit from a corpse.
  // Lasts 50 seconds or until the avatar dies." (Liquipedia / Wowpedia, Avatar of Vengeance.)
  //
  // It is a RAISE-FROM-CORPSE row, and AbilityMetaData says so by sharing Raise Dead's own
  // field group with it — `Rai1..Rai4` are declared `useSpecific=Arai,ACrd,AUcb,AIrd,Avng`,
  // and `Ucb5`/`Ucb6` are shared with Carrion Beetles alone. So the columns read:
  //   DataA "Units Raised"    1
  //   DataC "Unit Type"       even   ← a RAWCODE, hence dataStr (the Spirit of Vengeance)
  //   DataE "Max Summoned"    6      ← Liquipedia's "Max Units Summoned: 6"
  //   Rng1                    600    Dur1 50    Cool1 2    Cost1 25    targs1 air,ground,dead
  //
  // Same shape as Carrion Beetles (which is why the two share those last two columns), with
  // two differences: the Spirits are on a CLOCK rather than permanent, and they are BOUND —
  // the Avatar's death (or its own 180s expiring) takes every one of them with it.
  //
  // Nothing here makes them invulnerable: they carry it themselves. `Units\UnitAbilities.slk`
  // gives `even` the whole ability list `Avul` — "Invulnerable (Neutral)" — which the spawn
  // path already reads as `baseInvulnerable`. The ability that raises them says nothing about
  // it, and neither should this.
  Avng: (api, caster, def, rank) => summonFromCorpse(api, caster, def, rank, { bound: true }),
  // === the Meat Wagon's cargo =============================================================
  // The fourth corpse shape (see sim/corpses.ts): the wagon SPENDS nothing. It picks bodies
  // up, drives them somewhere, and puts them down again — and its cargo stays usable the
  // whole time, which is the point of the unit. Liquipedia is explicit: "Dropping corpses is
  // not required for Necromancers to cast Raise Dead."
  //
  // Three rows on `umtw` (`abilList = Sch2,Amel,Amed,Apts,Aexh`) split the job:
  //   `Sch2` (code `Amtc`) "Cargo Hold"  DataA 8 — the CAPACITY, and nothing else
  //   `Amel`               "Meat Load"   Rng1 100, Area1 600, `Order=loadcorpse`, autocast
  //   `Amed`               "Meat Drop"   no target at all, `Order=unloadcorpse`
  //
  // Get Corpse: one body into the hold, and the capacity comes off the wagon's OWN Cargo Hold
  // row rather than a constant here — a custom map that widens the wagon widens it there.
  Amel: (api, caster, def, rank) => {
    const lvl = def.levelData[rank - 1];
    const cap = api.cargoCapacity(caster);
    if (cap > 0 && api.heldCorpseCount(caster.id) >= cap) return;
    // `Rng1` = 100 is how close it has to be, not how far it can see: the press and the autocast
    // both drive the wagon the rest of the way (world.ts bodyFor, tickAutocast). Off its hull, as
    // the walk that brought it here is measured (castGap).
    api.claimCorpses(caster, def, caster.x, caster.y, (lvl.castRange || 100) + caster.radius, 1, { hold: true, forLoad: true });
  },
  // Drop All Corpses: the whole hold, where the wagon now stands. `targs1` is bare `_` and
  // there is no range, no cost and no cooldown — it is a door being opened.
  Amed: (api, caster) => {
    api.dropHeldCorpses(caster.id, caster.x, caster.y);
  },

  // Summon Bear / Quilbeast / Hawk (Beastmaster) — one beast beside the caster.
  ANsg: (api, caster, def, rank) => summonSpell(api, caster, def, rank, { count: summonedCount(lv(def, rank)), atPoint: false }),
  ANsq: (api, caster, def, rank) => summonSpell(api, caster, def, rank, { count: summonedCount(lv(def, rank)), atPoint: false }),
  ANsw: (api, caster, def, rank) => summonSpell(api, caster, def, rank, { count: summonedCount(lv(def, rank)), atPoint: false }),
  // Scout (Priestess) — summon a flying owl for vision.
  AEst: (api, caster, def, rank) => summonSpell(api, caster, def, rank, { count: summonedCount(lv(def, rank)), atPoint: false }),
  // Summon Lava Spawn (Firelord) — one lava spawn beside the caster, the Water Elemental's
  // way (instant order `lavamonster`; no target, see data/abilities.ts).
  // …and it comes apart as it fights (SimWorld.tickSplit).
  ANlm: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    if (!lvl.summon) return;
    for (let i = 0; i < Math.max(1, Math.round(d(lvl, 0, 1))); i++) {
      api.requestSummon(lvl.summon, caster.x, caster.y, caster.facing, caster.owner, caster.team, summonLife(lvl), caster.id, summonArt(def), false, false, undefined, undefined,
        { split: { abilityId: def.id, rank, generation: 1, attacks: 0, left: 0 } });
    }
  },
  // Serpent Ward (Shadow Hunter) — a stationary attack ward at the point.
  AOwd: (api, caster, def, rank, ctx) => summonSpell(api, caster, def, rank, { count: summonedCount(lv(def, rank)), atPoint: true }, ctx),
  // Tornado (Naga, ult) — a roaming tornado at the point, which nothing can hurt (SimUnit.tornado).
  ANto: (api, caster, def, rank, ctx) => summonSpell(api, caster, def, rank, { count: 1, atPoint: true, tornado: true }, ctx),
  // Pocket Factory (Tinker) — a factory thrown to the point, which makes Clockwerk Goblins until
  // its time is up (SimWorld.startFactory, where the columns Nsy1..Nsy5 are read).
  ANsy: (api, caster, def, rank, ctx) => api.startFactory(caster, def, rank, ctx.x, ctx.y),
  // Storm, Earth and Fire (Brewmaster, ult) — split into three pandaren.
  // The three are three DIFFERENT units, and the row says which: `UnitID1` is empty and DataA
  // (`Nef1`, a `unitList` in AbilityMetaData.slk) is "npn1,npn2,npn3" — Storm, Earth and Fire,
  // one of each (issue #359; three copies of the fallback's `npn1` was three Storms).
  ANef: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    const ids = (lvl.dataStr[0] ?? "").split(",").map((s) => s.trim()).filter((s) => s.length === 4);
    if (!ids.length) return summonSpell(api, caster, def, rank, { count: 3, atPoint: false });
    const life = summonLife(lvl);
    const art = summonArt(def);
    // The caster is the three of them for as long as they last (SimWorld.splitBody).
    api.splitBody(caster, life, ids.length);
    // They stand up round him, `Area1` (128) out, the last of the list first, and are on the field
    // 0.9 s later: npn3 at 210 degrees, npn2 at 330, npn1 at 90 (tools/abilities-lab A 182).
    ids.reverse().forEach((id, i) => {
      const at = (Math.PI * 7) / 6 + (i * Math.PI * 2) / ids.length;
      const out = lvl.area || 128;
      // No summons, for all their clock: a Disenchant over the three takes nothing off Storm and
      // Fire ("Everything about Dispelling Summons", 2:31).
      api.requestSummon(id, caster.x + Math.cos(at) * out, caster.y + Math.sin(at) * out, caster.facing, caster.owner, caster.team, life, caster.id, art, true, false, undefined, undefined, { notSummon: true, hiddenFor: 0.9, pieceOf: caster.id });
    });
  },
  // Phoenix (Blood Mage, ult) — summon a phoenix beside the caster.
  AHpx: (api, caster, def, rank) => summonSpell(api, caster, def, rank, { count: summonedCount(lv(def, rank)), atPoint: false }),
  // Vengeance (Warden, ult) — "Creates a powerful avatar that summons invulnerable spirits
  // from nearby corpses to attack your enemies" (Ubertip). It is a SUMMON, and the data says
  // exactly what of: `Esv1 "Number of Summoned Units"` = 1 of `UnitID1 = espv`, the Avatar of
  // Vengeance (level 7, 1200 hp, a 450-range missile attack) for `Dur1` = 180 seconds. The
  // Avatar carries `Avng` on autocast — raising the `even` Spirits is ITS ability, not this
  // one. It was filed as a passive in KNOWN_ABILITIES, which is why the button did nothing
  // at all: with no target type there was no order to give.
  //
  // Its birth is `Missileart = …\SpiritOfVengeance\SpiritOfVengeanceBirthMissile.mdl` and
  // the Avatar leaves on `Targetart` (feralspiritdone), which summonArt reads via
  // `[BEsv] Effectart`.
  AEsv: (api, caster, def, rank) => summonSpell(api, caster, def, rank, { count: summonedCount(lv(def, rank)), atPoint: false }),

  // Mirror Image (Blademaster) — conjure illusions (copies of the caster's type).
  // Mirror Image (Blademaster) — the whole ability is a staged shuffle (the caster
  // vanishes, MirrorImageCaster plays, missiles fly out, and images land alongside the
  // real hero on random tiles), so it runs as its own sequence in the world rather than
  // as a plain summon. See startMirrorImage.
  //
  // It was summonMany'd off `d(lvl, 1, …)` — DataB — which AbilityMetaData names "Damage
  // Dealt (%)" and the data sets to 0. `Math.max(1, 0)` meant exactly one image at every
  // rank, for an ability whose entire tooltip is about the count going 1 → 2 → 3. The
  // count is DataA, "Number of Images".
  AOmi: (api, caster, def, rank) => api.mirrorImage(caster, def, rank),

  // Inferno (Dreadlord, ult) — an infernal crashes down at the point, dealing
  // dataA impact damage to enemies in `area`, then fights for the duration.
  // The Infernal FALLS: `Uin3 "Impact Delay"` = 1 second between the press and the crash, so
  // the meteor is in the air while `InfernalBirth.mdl` (the row's `Effectart`) plays, and the
  // damage, the stun and the demon all arrive together when it lands (SimWorld.startInferno).
  // Everything under it is STUNNED — `Dur1` 4 / `HeroDur1` 2 with `BuffID1 = BNin` — which is
  // most of what the ultimate is for and was the half this handler never applied.
  AUin: (api, caster, def, rank, ctx) => api.inferno(caster, def, rank, ctx.x, ctx.y),
  // …and `ANin` is the same ability under the CREEP's own code (the Pit Lord's, and the
  // Scroll of the Infernal's twin), not an alias of it — so it needs the row here or the
  // button does nothing at all.
  ANin: (api, caster, def, rank, ctx) => api.inferno(caster, def, rank, ctx.x, ctx.y),

  // Rain of Chaos (`ANrc`, and `ANr3` under the same code — Archimonde's, Balnazzar's,
  // Tichondrius's): "Calls down multiple Infernals from the sky." (NeutralAbilityStrings). Its
  // columns, labelled by the World Editor's own strings (`Nrc1`/`Nrc2`):
  //   DataA "Ability for Unit Creation"   ANin   — what each drop IS: the creep Inferno, with its
  //                                               own row's impact, stun and 360 s Infernal
  //   DataB "Number of Units Created"     2/3/4
  //   Dur1                                1/0.8/0.6 — the gap between drops, and the channel
  //   Area1 900, Rng1 1000
  // "Think: Inferno, but with more infernals and in random spots … Duration - Normal: the amount
  // of time the caster will stand there, channeling. It is also the amount of time between each
  // unit (so 2 seconds in this value and 4 units mean you have to stand there for approx 8
  // seconds)" (Wc3C, "The Warcraft III 'Weird' Ability Guide", 101804). So: a CHANNEL of DataB
  // waves `Dur1` apart (CHANNELED, channelDuration), each wave the referenced ability cast at a
  // random spot inside `Area1` of the point (SimWorld.summonWave). `Animnames = spell,slam`.
  ANrc: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const pc = caster.pendingCast;
    api.addSpellField({
      code: def.code, x: ctx.x, y: ctx.y, area: lvl.area || 900, damagePerWave: 0,
      waves: rainOfChaosDrops(lvl), interval: lvl.duration || 1,
      casterId: caster.id, art: "",
      unchanneled: !pc || pc.code !== def.code,
      summonWave: { cast: { abilityId: lvl.dataStr[0] || "ANin", rank } },
    });
  },

  // Dark Portal (`ANdp`, Archimonde): "Opens a portal, allowing demons to step through and do
  // Archimonde's bidding." `Ndp1..3` are "Summoned Unit Types" (DataA `nbal,nfel` — the Doom
  // Guard and the Fel Hound), "Minimum Number of Units" (DataB 3/3/5) and "Maximum Number of
  // Units" (DataC 5/6/6); `Effectart` is DarkPortalTarget.mdl. "Summons a random array
  // (customizable) of permanent summons; only summon that does this" (Wc3C 101804): no clock on
  // them. They come through `Dur1` (1 s) after the portal opens — OURS to read the column as
  // the portal's opening, since it labels nothing else — as one wave of a field at the point.
  ANdp: (api, caster, def, rank, ctx) => {
    const lvl = def.levelData[rank - 1];
    const types = (lvl.dataStr[0] || "").split(",").map((t) => t.trim()).filter(Boolean);
    if (!types.length) return;
    if (def.effectArt) api.emitEffect(def.effectArt, ctx.x, ctx.y, 0);
    const min = Math.max(0, Math.round(d(lvl, 1, 3)));
    api.addSpellField({
      code: def.code, x: ctx.x, y: ctx.y, area: 0, damagePerWave: 0, waves: 1, interval: 0,
      delay: lvl.duration || 1, casterId: caster.id, art: "",
      summonWave: { units: { types, min, max: Math.max(min, Math.round(d(lvl, 2, min))) } },
    });
  },

  // Animate Dead (Death Knight, ult) — `targs1 = air,ground,dead`, the same corpse-eating
  // family as Carrion Beetles, and cast the same way: pressed, not aimed. It sweeps `Area1`
  // = 900 around the Death Knight and stands `Uan1 "Number of Corpses Raised"` = 6 of the
  // bodies back up.
  //   DataB — `Hre2 "Raised Units Are Invulnerable"` = 1. They cannot be killed; they simply
  //           run out (`Dur1` = 40s at rank 1, 120 after) — which is the whole ultimate.
  // What comes back is a SUMMON, not the unit that died: it keeps the corpse's body and its
  // weapon and loses everything else it once knew (spells, autocast, its own abilities), and
  // it leaves no second corpse behind. That is what `raiseCorpses` builds.
  //
  // The burst each body rises in is `Specialart = …\Undead\AnimateDead\AnimateDeadTarget.mdl`
  // (the ability row has no Casterart at all, so the old read drew nothing).
  AUan: animateDeadSpell,
  // The creep's row, a code of its own: the same fields, but `Hre2` is 0, so what a Death Revenant or
  // a Satyr Hellcaller raises can be killed (120 s, 250 mana).
  ACad: animateDeadSpell,

  // ======================================================================
  //  ITEM abilities (issue #130)
  //
  //  An item's active is an ability row like any other — same `targs1`, same `Area1`,
  //  `Dur1`, `Cool1` and Data columns — so it belongs in this table with the rest and is
  //  dispatched on its base `code` exactly the same way (world.ts useItem). The Data column
  //  names quoted below are the game's own, read out of `Units\AbilityMetaData.slk`'s
  //  `useSpecific` rows through `UI\WorldEditStrings.txt`, and every number is the 1.30.4
  //  row's. Where a row reuses another ability's metadata block (`Aste` borrows Death
  //  Pact's Udp1..5) the item's own Ubertip is what the reading follows, and says so.
  // ======================================================================

  // Scroll of Protection (`AIda`, "ItemDefenseAoe") — "Increases the armor of all friendly
  // units in an area around your Hero by <AIda,DataA1> for <AIda,Dur1> seconds."
  //   DataA "Defense Bonus"     2      DataB "Hit Points Gained"   (Arcane Scroll: 150)
  //   DataC "Mana Points Gained" (100) Area1 600, Dur1 30
  // The Arcane Scroll (`AIdb`) is the same row with the two restore columns filled in —
  // "restores 150 hit points, 100 mana, and grants 2 bonus armor" — which is why the heal
  // is read here rather than given a code of its own.
  AIda: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    for (const t of alliesInArea(api, caster, def, caster.x, caster.y, lvl.area || 600, { self: true })) {
      api.applyBuff(t, { kind: "armor", group: "item:defense", timeLeft: dur(lvl, t) || 30, sourceId: caster.id, value: d(lvl, 0, 2), ...fx(def) });
      if (d(lvl, 1) > 0) api.spellHeal(t, d(lvl, 1));
      if (d(lvl, 2) > 0) t.mana = Math.min(t.maxMana, t.mana + d(lvl, 2));
    }
  },

  // Scroll of Speed (`AIsa`) / Rune of Speed (`APsa`) — "Increases the movement speed of the
  // Hero and nearby allied units to the maximum movement speed." DataA "Movement Speed
  // Increase" is 2, i.e. +200%, but the speed is SET, whatever else is on the unit
  // (TOP_SPEED_GROUP, recomputeStats).
  AIsa: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    for (const t of alliesInArea(api, caster, def, caster.x, caster.y, lvl.area || 600, { self: true })) {
      api.applyBuff(t, { kind: "haste", group: TOP_SPEED_GROUP, timeLeft: dur(lvl, t) || 10, sourceId: caster.id, value: d(lvl, 0, 2), value2: 0, ...fx(def) });
    }
  },

  // Potion of Speed (`AIsp`) — the same buff on the drinker alone (no Area1 at all):
  // "+<AIsp,DataA1,%>% movement speed for <AIsp,Dur1> seconds", i.e. +60% for 45s.
  AIsp: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    api.applyBuff(caster, { kind: "haste", group: "item:speed", timeLeft: dur(lvl, caster) || 45, sourceId: caster.id, value: d(lvl, 0, 0.6), value2: 0, ...fx(def) });
  },

  // Potion of Invisibility (`AIv1`, 120s) / of Greater Invisibility (`AIv2`, 180s). The row
  // carries nothing but a duration and `Binv`: everything the tooltip describes —
  // untargetable unless detected, and the fade breaking the moment the hero "attacks, uses
  // an ability, or casts a spell" — is what the `invisible` buff already means (world.ts
  // breakInvisibility).
  //
  // Unlike Wind Walk this row has no DataA at all, which does NOT make the drink instant:
  // a stated 0.00 transition and no column are the same thing to the engine, and both come on
  // over its own reaction delay (`invisTransition` — see there for why, and for the sources).
  // It carries no Backstab Damage: that is `[AOwk]` DataC and nothing else in the game has one.
  AIvi: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    api.applyBuff(caster, { kind: "invisible", group: "item:invis", timeLeft: dur(lvl, caster) || 120, sourceId: caster.id, delay: invisTransition(0), ...fx(def) });
  },

  // Potion of Restoration (`AIre`) — DataA "Hit Points Restored" 500, DataB "Mana Points
  // Restored" 200, both AT ONCE and on the drinker alone. (The over-time twin is `AIrg`,
  // and the area twin `AIra`; three codes, three shapes, one family.)
  AIre: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    api.spellHeal(caster, d(lvl, 0, 500));
    caster.mana = Math.min(caster.maxMana, caster.mana + d(lvl, 1, 200));
  },

  // Vampiric Potion (`AIpv`) — "Adds <AIpv,DataA1> bonus damage and a life-stealing attack
  // to the Hero" for 20 seconds.
  //   DataA "Damage Bonus"    12
  //   DataB "Life Steal Amount" 0.75   DataC "Amount Is Raw Value" (unset ⇒ a fraction)
  // The life steal is the same `lifesteal` the Vampiric Aura grants, so a potion drunk under
  // an aura does not stack two — the strongest wins, which is the buff system's own rule.
  //
  // What the drinker WEARS is on the ability and not on the buff: `[AIpv] Casterart =
  // VampPotionCaster.mdl`, `Casterattach = origin`, while `[BIpv]` names an icon alone
  // (Units\ItemAbilityFunc.txt). The model is a STATE and not a flash — a Birth, a one-second Stand
  // that loops (a stream of red dust drawn in) and a Death — so it is worn on the buff: it lasts as
  // long as the potion does, and goes with it when a dispel ends it early.
  AIpv: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    const time = dur(lvl, caster) || 20;
    const own = fx(def);
    const worn = own.fx.length || !def.casterArt ? own
      : { ...own, art: def.casterArt, fx: [{ path: def.casterArt, attach: def.casterAttach.length ? def.casterAttach : ["origin"] }] };
    api.applyBuff(caster, { kind: "damage", group: "item:vampiric", timeLeft: time, sourceId: caster.id, value: d(lvl, 0, 12), ...worn });
    api.applyBuff(caster, { kind: "lifesteal", group: "item:vampiric", timeLeft: time, sourceId: caster.id, value: d(lvl, 1, 0.75) });
  },

  // Anti-magic Potion (`AIxs`, code `Aami`) — "Gives the Hero immunity to magical spells for
  // <AIxs,Dur1> seconds." Its buff pair is `Bams,Bam2`, the Anti-magic Shell's, but the row
  // carries no "Max Damage Absorbed" column at all: this is the pre-TFT shell, the one that
  // cannot be targeted by magic rather than the one that soaks a pool. That is exactly what
  // `magicImmune` is, so it rides a timed `invuln`-shaped flag of its own.
  Aami: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    api.applyBuff(caster, { kind: "magicImmune", group: "item:antimagic", timeLeft: dur(lvl, caster) || 15, sourceId: caster.id, ...fx(def) });
  },

  // Dust of Appearance (`AItb`) — "sprays fine powder in a target area. This makes any
  // invisible enemy units or units using shadowmeld/wind walk within that area visible to your
  // team" (classic.battle.net, charged items; Liquipedia). It is NOT a reveal: it lights no fog
  // at all. It MARKS the bodies it lands on — the `Bdet` buff (`BuffID1`, "The Dust of
  // Appearance reveals invisible units to enemy players.", ItemAbilityStrings [Bdet]) — and a
  // marked unit is detected by the duster's side wherever it walks for `Dur1` = 20 seconds
  // (teamDetects). Who it lands on is the row's own Targets Allowed (`air,ground,ward,enemy,
  // neutral,vuln,invu`) inside `Area1` = 1000 round the user, and seen or
  // hidden alike: who presses Wind Walk under the powder is shown (tools/items-lab B 259, F 610). `DataA "Detection Type"` = 3 is the enum
  // every detector carries, not a radius.
  //
  // Its art is `[AItb] Casterart = AItbTarget.mdl` with no Casterattach: the puff on the user,
  // its one Stand played ONCE (the model has no Birth). The item's `[Bdet]` (ItemAbilityFunc)
  // names no model to wear, so the mark is worn bare — the second `[Bdet]` in
  // CommonAbilityFunc.txt carries the Magic Lariat's icon and the Aerial Shackles model, a
  // different buff's art, and is not what a dusted unit wears.
  AItb: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    const radius = lvl.area || 1000;
    for (const t of api.unitsInArea(caster.x, caster.y, radius)) {
      if (t.hp <= 0 || !api.hostile(caster, t)) continue;
      if (!api.admits(def, t) || !api.allows(caster, def, t)) continue;
      api.applyBuff(t, { kind: "dusted", group: "dust", timeLeft: dur(lvl, t) || 20, sourceId: caster.id, value: caster.team, art: "", fx: [], buffId: buffIdOf(def) || "Bdet" });
    }
    // …and heard: the puff's own `SNDxANDT` event, RevealMap.wav (see REVEAL_TARGET_ART).
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id, 0, def.casterAttach, { anim: "stand", sound: true });
  },

  // Crystal Ball (`AIta`, "ItemDetectAoe") — "Reveals a targeted area. Invisible units are
  // also revealed." Area1 900 is what it lights, `DataA "Detection Radius"` = 3 is the same
  // enum again (the metadata calls this one a radius, but the value is the type — reading it
  // as a distance gives a three-unit circle, which is the trap True Sight already fell into).
  // The Arcane Tower's Reveal (`AHta`) is this code too, and brings its own row's numbers.
  //
  // `Casterart = CrystalBallCaster.mdl`, `Casterattach = overhead` (ItemAbilityFunc [AIta],
  // HumanAbilityFunc [AHta]): the ball hangs over the user's head for as long as it is
  // looking — Birth, its Stand held for the whole `Dur1`, then its Death (the "hold" shape).
  AIta: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    const seconds = dur(lvl, caster) || 10;
    revealPlace(api, caster.owner, caster.team, ctx.x, ctx.y, lvl.area || 900, seconds);
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id, seconds, def.casterAttach, { anim: "hold" });
  },

  // Reveal (`Andt`, "Neutral Detection (Reveal ability)") — the Goblin Laboratory's: "Reveals
  // an area of the map. |nDetects invisible units. |nLasts <Andt,Dur1> seconds."
  // (NeutralAbilityStrings [Andt]). Area1 900, Dur1 6. The lab is Neutral Passive, so the
  // side that sees is the one that PAID (`ctx.onBehalfOf`, SimWorld.neutralCast); its price is
  // `Ndt1`/`Ndt2` (DataA/DataB, gold 50 / lumber 0), charged there rather than here.
  Andt: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    const by = ctx.onBehalfOf ?? caster;
    revealPlace(api, by.owner, by.team, ctx.x, ctx.y, lvl.area || 900, dur(lvl, caster) || 6);
  },

  // Potion / Glyph of Omniscience (`AIrv`, "ItemRevealMap") — "Reveals the entire map for
  // <AIrv,Dur1> seconds." No Area1: the area IS the map, so the radius is the one number
  // here that cannot come off the row.
  AIrv: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    api.revealArea(caster.owner, caster.team, { x: 0, y: 0, radius: WHOLE_MAP_RADIUS, seconds: dur(lvl, caster) || 5, detect: true });
  },

  // Flare Gun (`AIfa`) — "Reveals a target area on the map", Area1 1800, Dur1 45, Rng1 99999
  // (anywhere). The Mortar Team's Flare in an item: see `flare`.
  AIfa: (api, caster, def, rank, ctx) => flare(api, caster, def, rank, ctx, 45),

  // Flare (`Afla`, the Mortar Team's, `Requires=Rhfl`) — see `flare`.
  Afla: (api, caster, def, rank, ctx) => flare(api, caster, def, rank, ctx, 15),

  // Wand of Negation (`AIdi`) / Staff of Negation (`AIds`) / Rune of Dispel Magic (`APdi`) —
  // "Dispels all magical effects in a target area", `DataB "Damage To Summoned Units"` = 200
  // (250 on the rune). Dispel Magic (`Adis`) in every respect but the code, so it reads the
  // same columns; the rune's larger Area1 (800 against the wand's 200) is the only real
  // difference between the three.
  AIdi: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    api.dispelTrees(def, ctx.x, ctx.y, lvl.area || 200);
    if (def.targetArt) api.emitEffect(def.targetArt, ctx.x, ctx.y, 0);
    for (const t of api.unitsInArea(ctx.x, ctx.y, lvl.area || 200)) {
      if (!api.admits(def, t)) continue;
      api.dispel(t);
      if (t.isSummon && api.hostile(caster, t)) api.spellDamage(t, d(lvl, 1, 200), caster.id); // never one's own (tools/items-lab G 626)
    }
  },

  // Wand of Neutralization (`AIdc`, "ItemDispelChain") — "Hurls forth a stream of neutralizing
  // magic that bounces up to <AIdc,DataC1> times, dispelling units in its wake."
  //   DataB "Summoned Unit Damage"   DataC "Maximum Dispelled Units" 8
  // A CHAIN, not a circle: Area1 is how far each bounce may reach for its next link, the way Chain
  // Lightning's is, and the link count is the cap. Same walk as chainFrom below, with the rule it was
  // aimed by (targetRules.ts `dispellable`): it stays on the SIDE of the one it was aimed at, jumps
  // only to bodies it can do something for, and picks sides as Abolish Magic does — off a friend
  // comes the enemy's Slow and not his own Inner Fire (the 1.30.4 client, tools/items-lab K, M).
  AIdc: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    const first = api.getUnit(ctx.targetId);
    if (!first) return;
    const max = Math.max(1, Math.round(d(lvl, 2, 8)));
    const foe = api.hostile(caster, first);
    const chain = chainFrom(api, caster, def, first, max, lvl.area || 400, "any", (t) => api.hostile(caster, t) === foe && api.dispellable(t, !foe));
    for (const t of chain) {
      api.dispel(t, foe ? "positive" : "negative");
      if (t.isSummon && api.hostile(caster, t)) api.spellDamage(t, d(lvl, 1, 0), caster.id);
      if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    }
  },

  // The FIGURINES (`AIfs`) — Demonic Figurine, Ice Shard, Amulet/Talisman of the Wild,
  // Spiked Collar, Red Drake Egg, Stone Token, Book of the Dead. One code, eight items, and
  // the whole difference between them is four columns:
  //   DataA "Summon 1 - Amount"   DataC "Summon 1 - Unit Type"
  //   DataB "Summon 2 - Amount"   DataD "Summon 2 - Unit Type"
  // Note the unit types are in the DATA columns as strings (`nba2`, `nsce`/`nsca`), NOT in
  // `UnitID1` where a summon normally puts them — reading `lvl.summon` here finds nothing
  // and the item summons air. Only the Book of the Dead fills the second pair (3 Skeleton
  // Warriors AND 3 Skeleton Archers).
  AIfs: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    for (const [countIdx, typeIdx] of [[0, 2], [1, 3]] as const) {
      const typeId = lvl.dataStr[typeIdx] || "";
      const count = Math.round(d(lvl, countIdx, 0));
      if (!typeId || count <= 0) continue;
      summonMany(api, caster, def, typeId, caster.x, caster.y, count, lvl.duration || 180);
    }
  },

  // Scepter of the Sea (`AIwm`, "Watery Minion (item)") — `UnitID1` = nmrr on the item's own
  // row (the base `ANwm` carries `ncfs`, which is why the summon is taken off the ROW BEING
  // USED and never off the base code), DataA "Summoned Unit Count" = 2, Dur1 60. A plain
  // summon; the count is in DataA rather than the usual DataB, hence the explicit argument.
  ANwm: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    summonSpell(api, caster, def, rank, { count: Math.max(1, Math.round(d(lvl, 0, 2))), atPoint: false });
  },

  // Ancestral Staff (`AIsh`, "Summon Headhunter (item)") — `UnitID1` = otbk (Troll Berserker),
  // DataB "Number of Summoned Units" = 2, Dur1 60. Same shape, the count one column further
  // along — which is exactly what summonSpell's own default reads, so it needs no argument.
  AIsh: (api, caster, def, rank) => summonSpell(api, caster, def, rank, { count: 0, atPoint: false }),

  // Monster Lure (`AImo`) — "Creates a ward that draws nearby creeps to it." `UnitID1` = nlur,
  // DataA "Number of Lures" = 1, Dur1 60, and the ward is placed WHERE YOU CLICK (Rng1 500).
  // The drawing itself is the lure unit's own business, not the item's.
  AImo: (api, caster, def, rank, ctx) => summonSpell(api, caster, def, rank, { count: summonedCount(lv(def, rank)), atPoint: true }, ctx),

  // Goblin Land Mines (`AIpm`, "ItemPlaceMine") — `UnitID1` = nglm, dropped at the clicked
  // point and permanent (no Dur1) until something walks into it.
  AIpm: (api, caster, def, rank, ctx) => summonSpell(api, caster, def, rank, { count: 1, atPoint: true }, ctx),

  // Wand of Illusion (`AIil`) — "Create an illusory double of the TARGETED unit." Mirror
  // Image copies the caster; this copies whoever you point it at, and does none of the
  // vanish-and-throw-missiles sequence (docs/illusions.md § Adding Wand of Illusion).
  //   DataB "Damage Received Multiplier" 2      Dur1 60
  // Note the shifted indices against `AOmi`: DataA there is "Number of Images", here it is
  // "Damage Dealt (%)" — and it is EMPTY on this row, which is the 0 that makes the copy
  // harmless. Reading DataB/DataC as Mirror Image does would give a double that hits for
  // double and takes nothing.
  AIil: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = lv(def, rank);
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    // The link is to WHAT WAS COPIED (`SimUnit.illusionOf`), which for this ability is the
    // target and not the presser — the two coincide for Mirror Image and only for it. The hero
    // holding the wand is the wrong answer: `levelUp` walks that link to level a hero's images
    // with him, so a double of a Grunt filed under the hero would ding, flash and stand there
    // as a level-6 Grunt the first time its owner levelled.
    api.createIllusion(t, caster.owner, caster.team, t.id, {
      durationSec: lvl.heroDuration || lvl.duration || 60,
      dealt: d(lvl, 0, 0),
      taken: d(lvl, 1, 2),
      unsummonArt: def.buffSpecialArt,
    });
  },

  // Cyclone (`Acyc` — the Druid of the Talon's, the Naga's `Acny`, the Harpy Queen's `ACcy`,
  // Cenarius's `SCc1` and the Wand of the Wind's `AIcy` are all this code) — "Tosses a target
  // non-mechanical enemy unit into the air, rendering it unable to move, attack or cast
  // spells, and stopping others from attacking or casting on it" (`[Acyc] Ubertip`). Dur1 20,
  // HeroDur1 6 (5.6 on the wand); `targs1` = ground,enemy,neutral,organic, which is what keeps
  // it off a Siege Engine (Liquipedia's patch history: "no longer affects mechanical units",
  // 1.10). The row's one Data column is `DataA "Can Be Dispelled"` = 1.
  //
  // The two halves of "into the air" are carried as a stun plus an invulnerability rather than
  // by changing what the unit IS: flipping `flying` would re-settle its pathing and hand it a
  // flyer's collision for the duration, and the unit is meant to keep its place on the ground —
  // its pathing footprint, its click volumes and its selection circle all stay where it was
  // standing. "Stopping others from attacking or casting on it" is total: an air unit cannot
  // shoot it either.
  //
  // The toss itself is DRAWN, and is data: the buff row's carrier (`[Bcyc] Effectart =
  // CycloneTarget.mdl`, `Targetattach = sprite,first` — see `buffCarrierOf`) stands on the
  // ground at the unit's feet and the unit's MODEL rides the funnel's own `Sprite First Ref`,
  // which the funnel lifts, spins and swings round its top (docs/spell-fx.md § Carriers).
  Acyc: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.hostile(caster, t)) return;
    const lvl = lv(def, rank);
    const time = dur(lvl, t) || 20;
    // `BuffID1 = Bcyc,Bcy2`, and the unit in the air wears the second: the one whose row says how
    // the tornado hangs (`Effectattach`), and the one the 1.30.4 client answers for.
    const worn = wornAs(api, buffAt(def, 1, rank));
    const carrier = api.buffCarrierOf(worn.buffId);
    api.applyBuff(t, { kind: "stun", group: "cyclone", timeLeft: time, sourceId: caster.id, ...worn, fx: carrier ? [...worn.fx, carrier] : worn.fx });
    api.applyBuff(t, { kind: "invuln", group: "cyclone", timeLeft: time, sourceId: caster.id, buffId: worn.buffId });
  },

  // Wand of Mana Stealing (`Aste`, "ManaSteal") — "Steals mana from a target unit and gives
  // it to the Hero", DataA = 50, Rng1 650, Cool1 10.
  //
  // The metadata block this row borrows is Death Pact's (`Udp1..5`: "Life Converted to Mana",
  // "Mana Conversion As Percent", …), which describes a different ability entirely — so the
  // Ubertip is what the reading follows, and DataA is taken as a flat 50 mana rather than as
  // a percentage of the target's pool. Flagged rather than guessed at silently: settling it
  // wants a measurement against the real client.
  //
  // It is SEEN at both ends and HEARD at the user's (ItemAbilityFunc [Aste]):
  // `Casterart = …\Other\Drain\ManaDrainCaster.mdl` on the user's chest and
  // `Targetart = …\Other\Drain\ManaDrainTarget.mdl` on the victim's — the Drain's own pair,
  // the mana streaming out of one body and into the other. The SOUND rides the caster model:
  // ManaDrainCaster.mdx parks one event, `SNDXAHDR`, on the first frame of its Birth (1133),
  // and AnimLookups turns AHDR into the AnimSounds row `SiphonManaCaster` →
  // `Abilities\Spells\Other\Drain\SiphonMana.wav`. The press's cast sound reaches it off the
  // art (castFires → playSpellSound walks the row's arts' Birth events), so nothing is cued
  // here — emitting `events` as well would play it twice.
  //
  // Both models are authored for a CHANNEL: a 134 ms Birth, a looping Stand [0, 1000] that is
  // the only clip whose emitters are switched on (every KP2V track drops to 0 at 1500, the
  // first frame of Death), and a Death [1500, 2500] in which what was thrown settles. A
  // plain one-shot plays only the Birth — one particle — so they are HELD for one pass of
  // their own Stand (1 s, read off the model) and then let die: Birth, Stand, Death.
  Aste: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = lv(def, rank);
    const stolen = api.burnMana(t, d(lvl, 0, 50));
    caster.mana = Math.min(caster.maxMana, caster.mana + stolen);
    api.emitLightning(def.lightning[0] ?? "", t, caster, undefined, undefined, undefined, true);
    if (def.casterArt) api.emitEffect(def.casterArt, caster.x, caster.y, caster.id, MANA_DRAIN_STAND, def.casterAttach, { anim: "hold" });
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id, MANA_DRAIN_STAND, def.targetAttach, { anim: "hold" });
  },

  // Wand of Shadowsight (`Ashs`) — "Gives the player vision of a target unit until that unit
  // is dispelled." The row carries no Dur1 at all, which is the data saying exactly that: the
  // reveal has no clock, it has a BUFF (`Bshs`), and losing the buff is what ends it.
  Ashs: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = lv(def, rank);
    api.applyBuff(t, { kind: "mark", group: "shadowsight", timeLeft: Infinity, sourceId: caster.id, ...fx(def) });
    api.revealArea(caster.owner, caster.team, {
      x: t.x, y: t.y, radius: lvl.castRange || 800, seconds: Infinity, follow: t.id, untilBuffGone: "shadowsight",
    });
  },

  // Control Magic (`AIcm` on the Gloves of Spell Mastery; the Spell Breaker's own `Acmg`) —
  // take an enemy SUMMONED unit for yourself. `DataA "Maximum Creep Level"` = 5 gates what
  // may be taken; the summon test is the ability's whole point ("Grants the ability to
  // control summoned units") and is not in `targs1`, which lists only kinds.
  Acmg: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    const lvl = def.levelData[Math.min(rank, def.levelData.length) - 1];
    if (!t || (!t.isSummon && t.summonLeft <= 0) || !api.hostile(caster, t)) return;
    api.changeOwner(t, caster.owner, caster.team);
    // It comes over CLEAN and with its life before it ("Everything about Control Magic"): every buff
    // goes, Doom and a friend's Bloodlust alike (3:01); its clock starts again at its own full length,
    // a Lava Spawn's 70 and not this row's 60 (2:16); and one that had none — a Carrion Beetle — is
    // given `Dur1`, labelled with this row's buff (2:38).
    api.wipeStatus(t);
    if (t.summonMax > 0) t.summonLeft = t.summonMax;
    else if (lvl && lvl.duration > 0) {
      t.summonLeft = t.summonMax = lvl.duration;
      t.timedLifeBuff = lvl.buffs[0] ?? "";
    }
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
  },

  // Scepter of Mastery (`AIco`, "ItemCommand") — "Transfers control of the targeted non-Hero
  // unit to the player who uses the Scepter. The transfer of control is PERMANENT." Charm in
  // everything but the code, so it IS Charm's handler; and like Charm it is capped by `DataA
  // "Maximum Creep Level"` = 5 (enforced with the rest of the refusals, in itemUseError, so a
  // click on something too big costs no charge).
  AIco: takeControl,

  // CLOUD (`Aclf`, the Dragonhawk Rider's) and the Horn of the Clouds (`AIfg`, the same code)
  // — "Cast on enemy buildings with ranged attacks to stop the buildings from attacking.
  // Lasts <Aclf,Dur1> seconds." It is a CLOUD over a spot, not a curse on a building, and every
  // part of it is a column:
  //   Area1 300, Dur1 30          the circle, and how long the Rider holds it
  //   targs1 vuln,invu,structure  buildings, nothing else
  //   DataA 2 (`Nsi1`, the Silence family's "Attacks Prevented") — a `silenceFlags` BIT
  //                               field (UI\UnitEditorData.txt: 1 melee, 2 ranged, 4 special,
  //                               8 spells). 2 is RANGED ATTACKS and nothing else, so a clouded
  //                               tower still casts, trains and researches, and a building with
  //                               no ranged weapon is not touched at all.
  //   BuffID1 Bclf                the buff the tower wears (its status icon, BTNCloudOfFog)
  //   EfctID1 Xclf                `Effectart = CloudOfFog.mdl` (Birth / Stand / Death, parsed
  //                               out of the install) + `Effectsoundlooped = CloudOfFogLoop`
  // `[Aclf] Animnames = stand,channel`: the Rider CHANNELS it (CHANNELED), so the cloud holds
  // its Stand while he does and dies with his channel — an order, a stun or his death. It is
  // the field that carries the buff (SpellFieldInit.holdBuff), so a building is clouded for
  // exactly as long as the cloud hangs over it. The Horn's bearer channels it too: "Allows
  // the Hero to channel the Cloud ability" ([sclp] Ubertip — SimWorld.holdItemChannel).
  // The other three columns are 0 on both stock rows and are the whole spell on a map's: Test of
  // Balance's Smoke Bomb and DotA's Smoke Screen are Clouds that blind and slow (`silenceStates`).
  Aclf: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    const total = lvl.duration || lvl.heroDuration || 30;
    const interval = 0.5;
    const pc = caster.pendingCast;
    api.addSpellField({
      code: def.code, x: ctx.x, y: ctx.y, area: lvl.area || 300,
      damagePerWave: 0, waves: Math.max(1, Math.round(total / interval)), interval,
      casterId: caster.id, art: "", loopSound: fieldLoop(def),
      centerArt: fieldArt(def),
      holdBuff: { states: silenceStates(lvl, -1), group: "cloud", buffId: buffIdOf(def, rank), level: buffLevel(def, rank), art: def.buffArt, fx: def.buffFx },
      unchanneled: !pc || pc.code !== def.code,
      targetFlags: def.targetFlags,
    });
  },

  // Spider Silk Broach (`AIwb`, "ItemWeb") — "Binds a target enemy AIR unit in webbing,
  // forcing the target to the ground." The Crypt Fiend's Web with an item's numbers
  // (Dur1 20, Rng1 400), and the same `root` buff carries it: world.ts's `webbed` derivation
  // is what actually brings the flyer down and lets ground units reach it.
  AIwb: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.hostile(caster, t)) return;
    const lvl = lv(def, rank);
    api.applyBuff(t, { kind: "root", group: "web", timeLeft: dur(lvl, t) || 20, sourceId: caster.id, value: 1, ...fx(def) });
  },

  // Rune of Shielding (`ANse`, "Spell Shield AOE") — "Creates a shield on nearby friendly
  // units that blocks the next negative spell that an enemy casts upon them." Area1 1400,
  // buff `BNss` — the same shield the Amulet of Spell Shield wears, handed to a whole army
  // at once. `DataA "Shield Cooldown Time"` is the amulet's regrow timer and is unset here:
  // a rune's shield is ONE block and then it is gone.
  ANse: (api, caster, def, rank) => {
    const lvl = lv(def, rank);
    for (const t of alliesInArea(api, caster, def, caster.x, caster.y, lvl.area || 1400, { self: true })) {
      api.applyBuff(t, { kind: "spellShield", group: "spellshield", timeLeft: Infinity, sourceId: caster.id, undispellable: true, ...spellShieldBuff(def) }); // a Dispel Magic leaves it up (tools/items-lab E 558)
    }
  },

  // === Mal'Ganis — the campaign Dreadlord (`Umal` heroAbilList, NeutralAbilityFunc) ======
  //
  // Dark Conversion (`ANdc`) — "Puts a target villager to sleep and converts it into a
  // zombie." Every half of that is a column:
  //   DataA "Race to Convert"  commoner   the only race it takes (UnitBalance `race`)
  //   Cast1 5                             the wind-up (tickCast), Mal'Ganis gesturing over it
  //   Dur1 6                              how long the villager sleeps before it turns
  //   UnitID1 nzom                        what it turns into
  //   BuffID1 BNdc                        the sleep — `Targetart = …\Sleep\SleepTarget.mdl`, and
  //                                       `Effectart = …\DarkConversion\ZombifyTarget.mdl` is
  //                                       the turn itself
  // The zombie is the CASTER's ("converts"); the sleeper can be killed before it turns, which is
  // why the turn is the world's clock and not this handler's (SpellApi.convert).
  ANdc: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || t.isHero || t.building) return;
    const lvl = lv(def, rank);
    const race = (lvl.dataStr[0] ?? "").trim().toLowerCase();
    if (race && race !== "_" && race !== "-" && t.race.toLowerCase() !== race) return;
    const into = lvl.summon;
    if (!into) return;
    const secs = lvl.duration || 6;
    api.applyBuff(t, { kind: "sleep", group: "darkconversion", timeLeft: secs, sourceId: caster.id, ...fx(def) });
    api.convert(caster.id, t.id, into, secs, def.buffEffectArt);
  },

  // Soul Preservation (`ANsl`) — "Puts a converted zombie into the nether-realm for later use."
  // `UnitID1 = nzom` is the body it takes, so the row says which units it is FOR; the "later
  // use" is the campaign's own script, which keeps the count. The unit leaves the map, not the
  // world's death path: nothing died, so there is no corpse and nobody is credited.
  ANsl: (api, _caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = lv(def, rank);
    if (lvl.summon && t.typeId !== lvl.summon) return;
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, 0);
    api.removeFromGame(t);
  },

  // Monsoon (`ANmo`, and the creep `ACmo`) — "Calls down a storm of lightning to strike enemy
  // units for <ANmo,DataA1> damage in a small target area. Lasts <ANmo,Dur1> seconds."
  //   DataA "Damage Dealt"  20    DataB "Damage Interval"  1.5    DataC "Building Reduction"  0.35
  //   Area1 300 (Rng1 500)        Dur1 12
  // The bolts are no waves. On the 1.30.4 client three bodies in the circle are struck each in its
  // own time: 83 gaps between one body's hits ran 0.87..2.50 s, 1.75 on the average, evenly spread
  // (tools/abilities-lab A 275). That is DataB give or take 35 %, and up to half a second on top;
  // the reading is ours, the numbers are the log's.
  // Its two models are on the two rows it names: `EfctID1 = XNmo` (`MonsoonRain.mdl`, the storm
  // over the circle, with `Effectsoundlooped = MonsoonLoop`) and `BuffID1 = ANmd`, whose
  // `Targetart = MonsoonBoltTarget.mdl` at `origin` is the bolt that strikes each unit a wave
  // reaches (hitArt). A CHANNEL, as its `Animnames = stand,channel` says: the same test's caster
  // stood in it for all fifteen seconds (world.ts CHANNELED).
  ANmo: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    const interval = d(lvl, 1, 1.5) || 1.5;
    const bolt = api.buffFxOf(lvl.buffs[0] ?? "")[0];
    api.addSpellField({
      code: def.code, x: ctx.x, y: ctx.y, area: lvl.area || 300,
      damagePerWave: d(lvl, 0, 20), waves: 1, interval, casterId: caster.id,
      bolts: { lasts: lvl.duration || 12, spread: 0.35, lag: 0.5, due: [] },
      buildingReduction: d(lvl, 2, 0),
      art: fieldArt(def), loopSound: fieldLoop(def),
      ...(bolt ? { hitArt: bolt.path, hitAttach: bolt.attach } : {}),
      mark: buffIdOf(def, rank),
    });
  },

  // === The melee units' own ================================================================
  //
  // Taunt (`Atau`, the Mountain Giant) — "The closest <Atau,DataA1> enemies are forced to attack
  // this unit. After <Atau,DataE1> seconds Taunt will activate again." (NightElfAbilityStrings)
  //   DataA "Prefer Hostiles" 10 — read by the tooltip as the COUNT taken, nearest first
  //   DataD "Number of Pulses" 2      DataE "Interval between Pulses" 3      Area1 450
  // `Casterart = …\Taunt\TauntCaster.mdl` goes off with each pulse. The pulses are the world's
  // (tickTaunts), because the second one is three seconds after the press.
  Atau: (api, caster, def, rank) => {
    api.taunt(caster, def, rank);
  },

  // War Club (`Agra`) — "Picks up a tree to give the Mountain Giant Siege damage, and increased
  // attack range. Lasts for <Agra,DataE1> strikes." The tree is the nearest trunk to the click in
  // reach of his hands (`Rng1` 32 from the hull, Eat Tree's reach); everything after is the
  // world's (SimWorld.grabTree): DataA "Attach Delay", DataC/DataD the attack index he puts down
  // and the one he picks up, DataE "Maximum Attacks".
  Agra: (api, caster, def, rank, ctx) => { api.grabTree(caster, def, rank, ctx.x, ctx.y); },

  // Sentinel (`Aesn`, the Huntress) — "Send an owl to a nearby tree to reveal the area around it.
  // Can see invisible units. Lasts <Aesn,DataE1> seconds." (NightElfAbilityStrings)
  //   DataB "Hovering Sight Radius" 900     DataE "Duration of Owls" 300     Rng1 800
  //   `[XEsn] Targetart = Units\NightElf\Owl\Owl.mdl` — the owl itself, sitting on the tree
  // `targs1 = tree`: the tree is not felled, it is a perch, so the nearest STANDING trunk to the
  // click is where the owl goes (SpellApi.treeNear) and the sight opens there, detecting, with
  // the owl sitting DataC "Hovering Height" (275) over it. DataA "In Flight Sight Radius" is
  // the owl's flight out, which this does not model — it is on its perch at once; DataD
  // "Number of Owls" (1) is one owl a cast. A dispel over the tree sends it off (dispelTrees).
  Aesn: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    const tree = api.treeNear(caster, ctx.x, ctx.y, (lvl.castRange || 800) + caster.radius);
    if (!tree) return;
    const secs = d(lvl, 4, 300);
    const key = api.perchKey();
    api.revealArea(caster.owner, caster.team, { x: tree.x, y: tree.y, radius: d(lvl, 1, 900), seconds: secs, detect: true, perch: key });
    // The owl lands a beat after the sight opens: a tree deep in a grove is in its own fog until
    // then, and an effect played into fog is played to nobody (RtsController.drainFxEffects).
    const owl = def.fxTargetArt || def.fxArt;
    if (owl) api.emitEffect(owl, tree.x, tree.y, 0, secs, undefined, { z: d(lvl, 2, 275), delay: 0.25, anim: "hold", key });
  },

  // Spell Steal (`Asps`, the Blood Elf Spell Breaker) — "Steals a positive buff from an enemy unit
  // and applies it to a nearby friendly unit, or takes a negative buff from a friendly unit and
  // applies it to a nearby enemy unit." (HumanAbilityStrings)
  //   Rng1 700 — the reach to the unit stolen FROM;  Area1 700 — "nearby", round the Spell Breaker
  // Which buff goes, and to whom, is `spellStealPlan`. The buff goes over WHOLE — every part of it
  // (an Inner Fire is an armour buff and a damage one), its numbers and its art — with the Spell
  // Breaker as its new source and its clock started again: "its duration is reset (applied for the
  // full duration as if cast anew)" (Liquipedia, Spell Breaker), so a Slow sent back at a hero is
  // the row's `HeroDur1` on him. It is carried by the row's `Missileart` from the one body to the
  // other (`SpellStealMissile.mdl`) and lands under `Targetart = …\SpellStealTarget.mdl` at
  // `overhead`. With nobody to take it the buff is simply gone, as by a dispel; the target art
  // then plays on the unit it left.
  Asps: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const plan = spellStealPlan(api, caster, def, rank, t, !!ctx.auto);
    if (!plan) return;
    const to = plan.to;
    for (const b of plan.buffs) api.takeBuff(t, b);
    if (!to) {
      if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id, 0, def.targetAttach);
      return;
    }
    for (const b of plan.buffs) {
      const row = b.spell ? api.abilityOf(b.spell) : undefined;
      const lvl = row ? lv(row, b.spellRank ?? 1) : undefined;
      const init: SimBuffInit = {
        kind: b.kind, group: b.group, timeLeft: (lvl && dur(lvl, to)) || b.total, sourceId: caster.id,
        value: b.value, value2: b.value2, art: b.art, fx: b.fx, buffId: b.buffId, level: b.level,
        ...(b.spell ? { spell: b.spell, spellRank: b.spellRank } : {}),
        ...(b.nonLethal ? { nonLethal: true } : {}),
        ...(b.grow ? { grow: b.grow } : {}),
      };
      if (b.kind === "hex") api.hexUnit(to, lvl, init); // a Polymorph brings its critter along
      else api.applyBuff(to, init);
    }
    api.missileBack(t, to, def);
    if (def.targetArt) api.emitEffect(def.targetArt, to.x, to.y, to.id, 0, def.targetAttach);
  },

  // Possession (`Apos`) — the Reign of Chaos Banshee's. The TFT `Aps2` beside it adds the hold
  // and the vulnerability; this row has neither: `Dur1` 0 and one column, DataA "Maximum Creep
  // Level" 5. Its `Cast1` 1 is the wind-up (tickCast), and once that is out her soul leaves at
  // once — the same world clock (SpellApi.possess) run for no seconds at all, with the same
  // ending: hidden, the missile, the change of hands where it lands (measured on 1.30.4).
  Apos: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t) return;
    const lvl = lv(def, rank);
    if (t.isHero || (t.isCreep && t.level > d(lvl, 0, 5))) return;
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    const hold = lvl.duration || 0;
    if (hold > 0) {
      api.applyBuff(t, { kind: "stun", group: POSSESSION_GROUP, timeLeft: hold, sourceId: caster.id, ...fx(def) });
      api.applyBuff(caster, { kind: "stun", group: POSSESSION_GROUP, timeLeft: hold, sourceId: caster.id });
    }
    api.possess(caster.id, t.id, hold, def);
  },

  // Submerge (`ANsu` — `Asb1` Myrmidon, `Asb2` Royal Guard, `Asb3` Snap Dragon) — the Burrow
  // row shape: DataA "Normal Form Unit" (`nmyr`) and `UnitID1` the submerged one (`nmys`), with
  // `Order=submerge` / `Unorder=unsubmerge` and `Dur1` the morph clip. Gated on `Rnsb`.
  ANsu: (api, caster, def, rank) => { api.morphToggle(caster, def, rank); },

  // Mana Flare (`Amfl`, the Faerie Dragon) — "Causes the Faerie Dragon to channel negative
  // magical energies that damage nearby enemies when they cast spells." `Order=manaflareon` and
  // `Unorder=manaflareoff` are the two halves of one button; the flare itself is the world's
  // (SimWorld.manaFlare / flareStrike), because what it answers is somebody ELSE's cast.
  Amfl: (api, caster, def, rank) => { api.manaFlare(caster, def, rank); },

  // Sacrifice (`Asac`, the Sacrificial Pit) — "Target an Acolyte to sacrifice it and turn it into
  // a Shade. Shades are invisible spirits that can see invisible units." (UndeadAbilityStrings)
  // `Rng1` 75 is the pit's edge, and the pit cannot walk: the Acolyte comes to IT
  // (TARGET_COMES_TO_CASTER). The row names no unit — `UnitID1` is blank on `[Asac]` — so the
  // Shade is the tooltip's, `ushd`, unless a map's own row names another. The Acolyte does NOT
  // become the Shade on the spot: it goes into the pit and is gone, and the pit TRAINS the Shade
  // on its queue for the Shade's own `bldtm` (15 s) — the pit selected afterwards reads
  // "Training" with the Shade's icon and a Cancel button, and the Shade walks out to the rally
  // point when the bar fills (SimWorld.sacrificeInto).
  Asac: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || t.isHero || t.building || !caster.building) return;
    const into = lv(def, rank).summon || SACRIFICE_SHADE;
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    api.sacrificeInto(caster, t, into, def.code);
  },

  // Mount Hippogryph / Pick up Archer (`Acoi` — `Aco2` on the Archer, `Aco3` on the Hippogryph)
  // and Dismount (`Adec`, the Hippogryph Rider). "Mounts a Hippogryph so that the Archer can
  // attack from the air." `Aco2`: DataA = the partner (`ehip`), `UnitID1` = what the two become
  // (`ehpr`), `Area1` 900 how far it will look for one; `Adec`: DataA and DataB = the two it
  // splits back into (`earc`, `ehip`). The world does the meeting (SimWorld.couple).
  Acoi: (api, caster, def, rank) => { api.couple(caster, def, rank); },
  Adec: (api, caster, def, rank) => { api.decouple(caster, def, rank); },

  // Mount Hippogryph (`Acoa`) / Pick up Archer (`Acoh`) — the AIMED twins of `Acoi`: the same
  // DataA partner (`ehip` / `earc`) and `UnitID1` result (`ehpr`), but `Order=mounthippogryph` /
  // `loadarcher` are unit orders (UI\TriggerData.txt `unitorderutarg`) with Rng1 100, so the
  // partner is the unit clicked. No stock unit carries either; the Archer and the Hippogryph
  // carry `Aco2`/`Aco3`, both `Acoi`.
  Acoa: (api, caster, def, rank, ctx) => { api.couple(caster, def, rank, ctx.targetId); },
  Acoh: (api, caster, def, rank, ctx) => { api.couple(caster, def, rank, ctx.targetId); },

  // Load Pilot (`Atlp`) / Drop Pilot (`Atdp`) — the Chaos-era tank's one-seat cockpit. `Atlp`
  // is aimed at `ground,player` (its own side's walker) with Rng1 80, and the hold it fills is a
  // transport's (SimWorld.cargoHold reads it as `Acar` with one seat); `Atdp` has no columns at
  // all and empties it. No stock unit carries either.
  Atlp: (api, caster, _def, _rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || t === caster || t.owner !== caster.owner || t.flying) return;
    api.boardPilot(caster, t);
  },
  Atdp: (api, caster) => api.dropPilots(caster),

  // Mind Rot (`ANmr`) — "Drains <ANmr,DataA1> mana from a target enemy unit over <ANmr,Dur1>
  // seconds." (NeutralAbilityStrings.) AbilityMetaData names DataA `Nmr1` "Mana Drained per
  // Second", so the 5 is a RATE for Dur1 30 / HeroDur1 10 — the mana bar's regeneration turned
  // negative, as Siphon Mana's victim side is. Its buff is `BNmr`.
  ANmr: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.hostile(caster, t) || t.maxMana <= 0) return;
    const lvl = lv(def, rank);
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
    api.applyBuff(t, { kind: "manaRegen", group: "mindrot", timeLeft: dur(lvl, t) || 30, sourceId: caster.id, value: -d(lvl, 0, 5), ...fx(def) });
  },

  // Disenchant (`Adch`, the Chaos-converted Spirit Walker's twin of Abolish Magic) — "Removes
  // all buffs from units in a target area. Deals <Adch,DataB1> damage to summoned units."
  // Area1 200, DataA "Mana Loss" 0 (a column the stock row leaves at nothing, read anyway so a
  // map that sets it gets it), DataB "Summoned Unit Damage" 300. Whom it reaches is its own
  // `targs1` (air,ground,ward,invu,vuln,enemy) — Dispel Magic's shape aimed at the enemy alone.
  Adch: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    if (def.targetArt) api.emitEffect(def.targetArt, ctx.x, ctx.y, 0);
    const manaLoss = d(lvl, 0, 0);
    for (const t of api.unitsInArea(ctx.x, ctx.y, lvl.area || 200)) {
      if (!api.admits(def, t)) continue;
      api.dispel(t);
      if (manaLoss > 0) t.mana = Math.max(0, t.mana - manaLoss);
      if (t.isSummon) api.spellDamage(t, d(lvl, 1, 300), caster.id);
    }
  },

  // Replenish (`Arpb`) — "Replenish the life and mana of a target friendly unit." The statue's
  // two pulses (`Arpl`/`Arpm`) in one row aimed at ONE unit: DataA "Hit Points Gained" 25, DataB
  // "Mana Points Gained" 25, Rng1 250, an autocast (`Orderon=replenishon`). The pulse's extra
  // columns (Max Units Affected, the charged count) do not apply to a single target. Refused
  // on a unit full on both bars (SimWorld.targetError), so autocast does not burn mana on it.
  Arpb: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || !api.ally(caster, t)) return;
    const lvl = lv(def, rank);
    replenishCasterArt(api, caster, def);
    api.spellHeal(t, d(lvl, 0, 25));
    t.mana = Math.min(t.maxMana, t.mana + d(lvl, 1, 25));
    if (def.targetArt) api.emitEffect(def.targetArt, t.x, t.y, t.id);
  },

  // Charge Gold and Lumber (`AAns`) — "Charges the player a fixed amount of gold and lumber."
  // DataA gold 50, DataB lumber 0, DataF "Charge Owning Player" 1: the unit's own owner pays,
  // and a press it cannot afford is refused at the button (SimWorld.castUseError). Bought from
  // a neutral building it is the BUYER who pays, at the door (SimWorld.neutralCast), so the
  // handler charges nothing then. The press does nothing else — what it is for is the map's
  // trigger on SPELL_EFFECT.
  AAns: (api, caster, def, rank, ctx) => {
    if (ctx.onBehalfOf) return;
    const lvl = lv(def, rank);
    if (d(lvl, 5, 1) === 0) return;
    api.chargePlayer(caster.owner, d(lvl, 0, 50), d(lvl, 1, 0));
  },

  // Spy (`Ansp`) — a neutral building's service: every structure of the buyer's enemies is
  // revealed for Dur1 10 s, DataC "Detection Type" 1 detecting as well. Its price is DataA
  // "Gold Cost per Structure" 100 × what it reveals + DataB "Lumber Cost per Use" 0, charged
  // at the door (SimWorld.neutralPrice). Pressed by a unit of a map's own, the caster's side sees.
  Ansp: (api, caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    const by = ctx.onBehalfOf ?? caster;
    api.revealEnemyStructures(by.owner, by.team, dur(lvl, caster) || 10, d(lvl, 2, 1) !== 0);
  },

  // Item Area tree/wall damage (`AIdm`) — the Goblin Land Mine's art on an item press that fells
  // what stands in its `Area1`. The stock row states no area and no damage, so it fells nothing
  // until a map gives it one; a tree is felled whole (api.fellTrees), as every tree-killer does.
  AIdm: (api, _caster, def, rank, ctx) => {
    const lvl = lv(def, rank);
    if (def.targetArt) api.emitEffect(def.targetArt, ctx.x, ctx.y, 0);
    if (lvl.area > 0) api.fellTrees(ctx.x, ctx.y, lvl.area, Infinity);
  },

  // Phoenix Fire (`Apxf`) — "Fires down streams of flame, lighting nearby enemies on fire." It is
  // not pressed: the Phoenix throws one `Missileart` (`Phoenix_Missile_mini.mdl`, 900, homing) at
  // a nearby enemy every `Cool1` 0.5 s (SimWorld.tickPhoenixFire), and this is the landing:
  //   DataA "Initial Damage" 20     DataB "Damage Per Second" 2     Dur1 10 / HeroDur1 7
  Apxf: (api, caster, def, rank, ctx) => {
    const t = api.getUnit(ctx.targetId);
    if (!t || t.hp <= 0 || t.magicImmune) return; // …immune since it was thrown: no burn either
    const lvl = lv(def, rank);
    api.spellDamage(t, d(lvl, 0, 20), caster.id);
    const dps = d(lvl, 1, 0);
    if (dps > 0 && t.hp > 0) api.applyBuff(t, { kind: "dot", group: "phoenixfire", timeLeft: dur(lvl, t) || 10, sourceId: caster.id, value: dps, ...fx(def) });
  },
};

/** How many Infernals one Rain of Chaos drops — DataB "Number of Units Created" (`Nrc2`).
 *  Shared with the channel's length (SimWorld.channelDuration), which is this many `Dur1`s. */
export function rainOfChaosDrops(lvl: AbilityLevel): number {
  return Math.max(1, Math.round(d(lvl, 1, 2)));
}

/** Sacrifice's Shade when the row names none — the tooltip's "turn it into a Shade". */
const SACRIFICE_SHADE = "ushd";

/** Buffs no Spell Steal takes: "Some status effects cannot be stolen (e.g., Frost Armor, Lightning
 *  Shield)" (Liquipedia, Spell Breaker). By buff group. */
const UNSTEALABLE: ReadonlySet<string> = new Set([FROST_ARMOR_GROUP, "lightningshield"]);
/** …and the ones its AUTOCAST leaves alone: "Some spells such as Anti-magic Shell, Unholy Frenzy,
 *  and Cyclone, are only affected if Spell Steal is cast on them manually" (classic.battle.net,
 *  Spell Breaker). */
const STOLEN_BY_HAND: ReadonlySet<string> = new Set(["antimagic", "unholyfrenzy", "cyclone"]);
/** The order buffs of steal priority 0 go in, first to last (Liquipedia, Spell Breaker): Spirit
 *  Link, Roar, Unholy Frenzy, Rejuvenation, Scroll of Protection, Polymorph. */
const ZERO_PRIORITY_ORDER = ["spiritlink", "roar", "unholyfrenzy", "rejuv", "item:defense", "hex"];

/**
 * Which buff Spell Steal would take off `t`, and who it would go to — or null when there
 * is nothing to take and the cast would do nothing, which is also what the AUTOCAST (`auto`) asks
 * before it spends 75 mana.
 *
 * From an ENEMY a buff its own side hung (one it wanted); from a FRIEND one the other side hung.
 * Only a CLOCKED buff a dispel could take is stealable (`survivesDispel`, `clockedBuff` — an aura
 * or a stance comes straight back), and its source must still be on the map to say whose it is,
 * the rule `worthDispelling` keeps. Never a HERO's: it "doesn't work on Hero spells"
 * (classic.battle.net); nor the two above.
 *
 * ONE buff goes a cast, all its parts together. Of several with a steal priority
 * (AbilityData `priority`) the LAST laid goes first; of those with none, ZERO_PRIORITY_ORDER
 * (Liquipedia). A unit with both kinds gives them up in an order that "seems random" there; the
 * ones with a priority go first here, and so does a listed 0 before an unlisted one — both ours.
 *
 * The recipient is "the unit closest to the Spell Breaker that does not already have the same
 * buff" (Liquipedia), inside `Area1` of him — for a stolen buff one of the caster's own, for a
 * returned curse an enemy — that this row's Targets Allowed admits, and the buff's own spell's
 * kinds too (ours: no Polymorph on a hero).
 *
 * A MAGIC-IMMUNE unit is never the recipient, whichever way the buff is going — the developer's
 * word on the original — which rules out the Spell Breaker himself and every other one. With no
 * recipient (`to` null) the buff is still taken and nobody gets it: "if there are no units
 * sufficiently close, the status effect is only dispelled" (Liquipedia).
 */
export function spellStealPlan(api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number, t: SimUnit, auto = false): { buffs: SimBuff[]; to: SimUnit | null; priority: number } | null {
  const fromEnemy = api.hostile(caster, t);
  let pick: SimBuff | null = null;
  let pickRow: AbilityDef | undefined;
  let pickRank = Infinity;
  for (let i = t.buffs.length - 1; i >= 0; i--) { // the latest first, so it wins a tie
    const b = t.buffs[i];
    if (survivesDispel(b) || !clockedBuff(b) || UNSTEALABLE.has(b.group)) continue;
    if (auto && STOLEN_BY_HAND.has(b.group)) continue;
    const src = api.getUnit(b.sourceId);
    if (!src) continue;
    const theirOwn = src.team === t.team;
    if (fromEnemy ? !theirOwn : theirOwn) continue;
    const row = b.spell ? api.abilityOf(b.spell) : undefined;
    if (row?.isHero) continue;
    const listed = ZERO_PRIORITY_ORDER.indexOf(b.group);
    const order = row?.stealPriority ? 0 : listed >= 0 ? 1 + listed : 1 + ZERO_PRIORITY_ORDER.length;
    if (order < pickRank) { pick = b; pickRow = row; pickRank = order; }
  }
  if (!pick) return null;
  const same = (b: SimBuff): boolean => b === pick || (pick!.group ? b.group === pick!.group : !!pick!.buffId && b.buffId === pick!.buffId);
  let to: SimUnit | null = null;
  let best = Infinity;
  for (const u of api.unitsInArea(caster.x, caster.y, lv(def, rank)?.area || 700)) {
    if (u === t || u.hp <= 0 || u.building || u.invulnerable || u.magicImmune || !api.admits(def, u)) continue;
    if (pickRow && !api.admits(pickRow, u)) continue;
    const wanted = fromEnemy ? u === caster || api.ally(caster, u) : api.hostile(caster, u);
    if (!wanted || u.buffs.some(same)) continue;
    const dd = Math.hypot(u.x - caster.x, u.y - caster.y);
    if (dd < best) { best = dd; to = u; }
  }
  return { buffs: t.buffs.filter(same), to, priority: pickRow?.stealPriority ?? 0 };
}

/**
 * Burning Oil's fire on the ground where a shell came down (`Abof`, the Demolisher's — gated on
 * `Robf`). It is Flame Strike's own column group — AbilityMetaData's `Hfs1..Hfs6` are declared
 * `useSpecific=AHfs,…,Abof`, so DataA..F mean here exactly what they mean there: "Full Damage
 * Dealt" 6 every "Full Damage Interval" 0.5, then "Half Damage Dealt" 3 every "Half Damage
 * Interval" 1, over `Area1` 150. `[Xbof] Effectart = …\FlameStrike\FlameStrikeEmbers.mdl` is the
 * fire, with `Effectsoundlooped = HumanFireLarge`.
 *
 * WHERE the full burn ends is `HeroDur1`, which nothing says in words and the numbers do: 1.01 is
 * two 0.5 intervals and a hair, i.e. three waves, and Flame Strike's own 2.67 at 0.33 is the nine
 * waves its Ubertip's "3 seconds" of 15 are. The half burn then ticks at the END of each interval
 * up to `Dur1`. Test of Balance writes it that way: its Firehand Gauntlets' row is `HeroDur1` 0,
 * `Dur1` 5.001, no full damage and 100 half damage, under "100 per second … Lasts 5 seconds"; read
 * as a third of the whole each, that fire burned for three of its five seconds.
 *
 * Both phases carry the art and the loop: the fire is on the ground until the last wave. The loop
 * used to ride the full burn alone, so it stopped dead a second after the shell landed.
 */
export function burningOilField(caster: SimUnit, def: AbilityDef, lvl: AbilityLevel, x: number, y: number): SpellFieldInit[] {
  const area = lvl.area || 150;
  const total = lvl.duration || 2.51;
  const fullDur = Math.min(total, lvl.heroDuration);
  const fullInt = d(lvl, 1, 0.5) || 0.5;
  const halfInt = d(lvl, 3, 1) || 1;
  const reduction = d(lvl, 4, 1);
  const base = { code: def.code, x, y, area, casterId: caster.id, buildingReduction: reduction >= 1 ? 0 : reduction, art: fieldArt(def), loopSound: fieldLoop(def) };
  const out: SpellFieldInit[] = [{ ...base, damagePerWave: d(lvl, 0, 6), waves: Math.floor(fullDur / fullInt) + 1, interval: fullInt }];
  const half = d(lvl, 2, 0);
  const halfWaves = Math.floor((total - fullDur) / halfInt);
  if (half > 0 && halfWaves > 0) out.push({ ...base, damagePerWave: half, waves: halfWaves, interval: halfInt, delay: fullDur + halfInt });
  return out;
}

/**
 * The Spell Shield buff (`BNss`) as it is WORN: its status icon and nothing else. The row's
 * `Targetart` is `SpellShieldCaster.mdl` at `origin`, but that model is no aura — its one
 * real clip is a 1-second `Stand` with the block's sound (`SNDXANSS`) at its first frame, so
 * worn as a buff it played that flash on a loop in front of the hero for as long as the shield
 * was up (issue #177). It is the BLOCK's art: SimWorld.consumeSpellShield plays it once, when
 * a spell is actually eaten. Shared by the Amulet (`ANss`) and the Rune of Shielding (`ANse`).
 */
export function spellShieldBuff(def: AbilityDef): { art: string; fx: BuffFx[]; buffId: string } {
  return { art: "", fx: [], buffId: buffIdOf(def) };
}

/** The radius that stands in for "the entire map" (Potion of Omniscience). Larger than any
 *  world bound a `.w3e` can describe — 480 tiles of 128 is 61 440 units across at the
 *  editor's maximum — so the circle always covers the whole grid whatever map is loaded. */
const WHOLE_MAP_RADIUS = 200000;


/** Level-data of the ability being cast (rank is 1-based). */
function lv(def: AbilityDef, rank: number): AbilityLevel {
  return def.levelData[Math.min(rank, def.levelData.length) - 1];
}

/**
 * SHAPE A of the corpse family — **one body becomes N of a FIXED type**.
 *
 * These rows share a field group and therefore a reading; AbilityMetaData declares
 * `Rai1..Rai4` as `useSpecific=Arai,ACrd,AUcb,AIrd,Avng`, and those five rows are the whole
 * shape. Only the numbers differ:
 *
 *   Raise Dead          `Arai`  DataA 2  DataC uske  Dur 45   Rng 600  — 2 skeletons a body
 *   Raise Dead (creep)  `ACrd`  DataA 2  DataC uske  Dur 40   Rng 600
 *   Rod of Necromancy   `AIrd`  DataA 2  DataC uske  Dur 65   Rng 600  — the item that copies it
 *   Carrion Scarabs     `AUcb`  DataA 1  DataC ucs1  Dur 0    Rng 900  DataE 5 — permanent
 *   Spirit of Vengeance `Avng`  DataA 1  DataC even  Dur 50   Rng 600  DataE 6 — bound
 *
 *   DataA `Rai1` "Units Raised"      how many climb out of the ONE body
 *   DataB `Rai2`                     …and how many of a SECOND type beside them
 *   DataC `Rai3` "Unit Type"         a RAWCODE, hence dataStr — not the SLK `unitid` column
 *   DataD `Rai4`                     the second type's rawcode
 *
 * The second pair is `Arai`'s LEVEL 2 and nothing else's: 1 `uske` + 1 `uskm`, which is Skeletal
 * Mastery — "Causes one of the two skeletons created by Raise Dead to be a Skeletal Mage"
 * ([Rusm] Ubertip). The research sets that level through its own `rlev` effect, and its `rrai`
 * half adds to the life of both (api.raiseDeadBonus). The bonus is the Raise Dead ROW's — in
 * Reign of Chaos the effect names it outright (`rrai,15,-,Arai`) — and the caster must list
 * the research, so the creep copy and the Rod of Necromancy raise at their own `Dur1`.
 *   DataE `Ucb5` "Max Summoned"      a live cap on the caster's total, 0 = uncapped
 *
 * `bound` is Vengeance's alone (its Spirits die with the Avatar). Everything else is data.
 */
function summonFromCorpse(api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number, o: { bound?: boolean } = {}): void {
  const lvl = lv(def, rank);
  const unit = lvl.dataStr[2] || lvl.summon || SUMMON_FALLBACK[def.code] || "";
  if (!unit) return;
  const cap = d(lvl, 4, 0);
  // The cap has two readings and the rows split on them. Vengeance REFUSES at its six Spirits
  // (corpseAutocastWants asks the same question so the Avatar does not bleed mana on it);
  // Carrion Beetles make ROOM: "If you summon a new beetle while you already have 6 active, the
  // oldest beetle will automatically die" (Liquipedia, Crypt Lord) — per Crypt Lord, and over
  // every beetle he has out, whatever rank raised it and burrowed or not (ucs1..3, ucsB/ucsC).
  const evicts = def.code === "AUcb";
  if (!evicts && cap > 0 && api.countOwned(caster.owner, unit) >= cap) return;
  // Nearest: you raise the body you are standing over, not the freshest one on the map.
  const [corpse] = api.claimCorpses(caster, def, caster.x, caster.y, corpseReach(def.code, lvl), 1);
  if (!corpse) return;
  const art = summonArt(def);
  let life = lvl.heroDuration || lvl.duration || 0;
  if (life > 0 && def.code === "Arai") life += api.raiseDeadBonus(caster);
  const n = Math.max(1, d(lvl, 0, 1));
  const unit2 = (lvl.dataStr[3] || "").trim();
  const n2 = unit2.length === 4 ? Math.max(0, d(lvl, 1, 0)) : 0;
  if (evicts && cap > 0) api.summonCapMake(caster.id, beetleTypes(def), cap, n);
  // …and they climb out of the body, so they land ON it (atPoint) rather than a step in
  // front of the caster — who, for Raise Dead, is 600 units away.
  for (let i = 0; i < n; i++) {
    api.requestSummon(unit, corpse.x, corpse.y, corpse.facing, caster.owner, caster.team, life, caster.id, art, true, o.bound);
  }
  for (let i = 0; i < n2; i++) {
    api.requestSummon(unit2, corpse.x, corpse.y, corpse.facing, caster.owner, caster.team, life, caster.id, art, true, o.bound);
  }
}

/** Every body a Carrion Beetles row can leave on the field: each rank's beetle and the
 *  burrowed form of each (`Abu2`/`Abu3` on the beetle swap it to `ucsB`/`ucsC`, a different
 *  unit id that is still the same beetle under the cap). The burrowed ids are read off the
 *  beetles' own Burrow rows where the install has them, with the stock pair as the floor. */
function beetleTypes(def: AbilityDef): string[] {
  const out = new Set<string>(["ucs1", "ucs2", "ucs3", "ucsB", "ucsC"]);
  for (const l of def.levelData) {
    const u = l.dataStr[2] || l.summon;
    if (u) out.add(u);
  }
  return [...out];
}

/**
 * SHAPE B of the corpse family — **up to N bodies get back up AS THEMSELVES**.
 *
 * The Hre1/Hre2 group: Resurrection and the two Runes, Animate Dead and its creep and item
 * copies. `DataA "Number of Corpses Raised"`, and the difference between the two halves of
 * the family is entirely in what comes back —
 *
 *   Resurrection `AHre`  Dur 0                    the unit itself, whole and permanent
 *   Animate Dead `AUan`  Dur 40, DataB 1          a timed, invulnerable SHELL
 *
 * — which `RaiseOptions` carries and world.ts honours. `targs1` decides WHOSE dead: `[AHre]
 * air,ground,dead,friend` is your own, `[AUan] air,ground,dead` is anybody's.
 *
 * Strongest first, because this one sweeps and takes SEVERAL (CorpseOrder). And what Resurrection
 * gives back goes to whoever lost it, an ally's to the ally (world.ts raiseClaimedCorpses).
 */
function raiseCorpses(api: SpellApi, caster: SimUnit, def: AbilityDef, rank: number, x: number, y: number, opts?: RaiseOptions): number {
  const lvl = lv(def, rank);
  const taken = api.claimCorpses(caster, def, x, y, corpseReach(def.code, lvl), Math.max(1, d(lvl, 0, 6)), { order: "strongest" });
  return api.raiseClaimed(taken, caster.owner, caster.team, { ...opts, durationSec: opts?.durationSec ?? 0, summoner: caster.id });
}

/** Generic summon: place `count` (0 ⇒ read dataA/dataB) copies of the ability's
 *  summoned unit (SLK `unitid`, or a per-code fallback) beside the caster or at a
 *  target point, for the (hero) duration. */
function summonSpell(
  api: SpellApi,
  caster: SimUnit,
  def: AbilityDef,
  rank: number,
  opts: { count: number; atPoint: boolean; ward?: WardRule; tornado?: boolean },
  ctx?: CastContext,
): void {
  const lvl = lv(def, rank);
  const unitId = lvl.summon || SUMMON_FALLBACK[def.code] || "";
  if (!unitId) return;
  const count = opts.count > 0 ? opts.count : Math.max(1, d(lvl, 1, d(lvl, 0, 1)));
  const x = opts.atPoint && ctx ? ctx.x : caster.x;
  const y = opts.atPoint && ctx ? ctx.y : caster.y;
  // A WARD lives for its `Dur1` and nothing else. The hero column is not a second reading of
  // the same number on every row: `[Asta]` is Dur1 150 / HeroDur1 2.5, and the 2.5 is the stun
  // a HERO gets from the trap ("Target stunned for 6 (Hero 2.5) sec.", classic.battle.net's
  // Witch Doctor page) — read as the trap's life it vanished two and a half seconds after it
  // was planted. Every other summon keeps the old reading, which no stock row tells apart.
  const life = opts.ward ? lvl.duration || 60 : summonLife(lvl);
  const cloak = opts.ward ? opts.ward.cloakAfter(lvl) : undefined;
  // The summon burst rides each unit (requestSummon's `art.summon`), fired where it
  // actually materializes. It used to be emitted once, here, at the CASTER's feet — so
  // three wolves fanned out around the Far Seer shared a single puff behind them.
  summonMany(api, caster, def, unitId, x, y, count, life, opts.atPoint, cloak, opts.tornado, !!opts.ward, rank);
}

/**
 * What a ward IS beyond a unit standing on a point: whether, and when, it disappears.
 *
 * Both of the Witch Doctor's hidden wards say so in their own Ubertip — `[Aeye]` "Summons an
 * invisible and immovable ward that provides vision in an area" and `[Asta]` "Summons an
 * invisible and immovable ward that stuns enemy land units around it" — while `[Ahwd]`'s says
 * "Summons an immovable ward" and nothing more. None of the three ward UNITS carries an
 * invisibility of its own (`UnitAbilities.slk`: oeye `Adt1,Aeth`, otot `Aeth`, ohwd `Aoar`), so
 * the cloak belongs to the ABILITY that planted it, which is where this keys it.
 *
 * `cloakAfter` is how long the ward stands in plain sight before it fades.
 */
interface WardRule {
  cloakAfter: (lvl: AbilityLevel) => number | undefined;
}

const WARDS: Record<"Aeye" | "Ahwd" | "Asta", WardRule> = {
  // The Stasis Trap states its fade: `Sta1` = DataA "Activation Delay" (WorldEditStrings
  // WESTRING_AEVAL_STA1), 10 seconds — the same ten seconds it cannot yet go off in
  // (world.ts tickWards). classic.battle.net's counter-advice is the two facts side by side:
  // "Kill the Stasis Trap before it becomes invisible… It takes 10 seconds to activate a Stasis
  // Trap."
  Asta: { cloakAfter: (lvl) => d(lvl, 0, 10) },
  // The Sentry Ward states NO delay — its row has no Data column at all, only `UnitID` — so
  // it takes the one fade rule every invisibility with a zero transition takes
  // (`invisTransition`, applied where the buff lands).
  Aeye: { cloakAfter: () => 0 },
  // …and the Healing Ward is not hidden at all.
  Ahwd: { cloakAfter: () => undefined },
};

/** One stat effect an aura grants to a unit in range. */
export interface AuraEffect {
  kind: BuffKind;
  value: number;
  value2?: number;
  rangedOnly?: boolean; // only benefits units with a ranged weapon (Trueshot)
  meleeOnly?: boolean; // only benefits melee units (Vampiric)
  /** Seconds the buff LINGERS once applied, for auras whose effect outlives the radius.
   *  Omitted for an ordinary aura, which re-applies on a short TTL and therefore fades the
   *  moment its holder walks out (see AURA_REFRESH). Disease Cloud is the exception the
   *  field exists for: catching the plague is not "standing in the cloud", and its own
   *  column says so — dataA is named "Aura Duration" and reads 120 seconds. */
  duration?: number;
  /** `value` is a FRACTION OF THE TARGET'S MAXIMUM, not a flat amount — so it can only be
   *  resolved once the target is known (the world multiplies it out). The regeneration
   *  auras say so in the data: their second Data column is literally named "Percentage"
   *  (AbilityMetaData → WESTRING_AEVAL_OAR2 / _NRE2) and reads 1, while the first holds
   *  0.01. A Fountain of Health restores 1% of a unit's max life per second, which is a
   *  very different thing for a Peasant than for a Mountain Giant. */
  pctOfMax?: boolean;
  /** The buff it leaves survives a dispel (`survivesDispel`). Disease Cloud's: "Cannot be
   *  removed via Mass Dispel and other such effects" (Liquipedia, Disease Cloud). */
  undispellable?: boolean;
}

/** Passive auras, applied each tick by the world to the caster + nearby allies.
 *  Keyed by base `code` → the effect(s) each aura grants at the shown level. Data
 *  columns verified against the MPQ + Liquipedia (see docs/REFERENCES.md). */
export const AURA_BUFFS: Record<string, (lvl: AbilityLevel) => AuraEffect[]> = {
  AHad: (lvl) => [{ kind: "armor", value: d(lvl, 0, 1.5) }], // Devotion — +armour
  AHab: (lvl) => [{ kind: "manaRegen", value: d(lvl, 0, 0.75) }], // Brilliance — +mana regen/sec
  // Endurance — `Oae1 "Movement Speed Increase (%)"` 0.10/0.20/0.30 and `Oae2 "Attack Speed
  // Increase (%)"` 0.05/0.10/0.15. Two columns: reading DataA for both doubled the attack half.
  AOae: (lvl) => [{ kind: "haste", value: d(lvl, 0, 0.1), value2: d(lvl, 1, 0.05) }],
  AUau: (lvl) => [
    { kind: "haste", value: d(lvl, 0, 0.1), value2: 0 }, // Unholy — +move speed
    { kind: "hpRegen", value: d(lvl, 1, 0.5) }, // …and hp regen
  ],
  AEar: (lvl) => [{ kind: "damagePct", value: d(lvl, 0, 0.1), rangedOnly: true }], // Trueshot — +ranged damage
  AOac: (lvl) => [{ kind: "damagePct", value: d(lvl, 0, 0.1) }], // Command — +attack damage
  // Vampiric — melee life steal. THREE rows ride this one entry, because the aura's whole
  // family shares the base `code` `AUav`: the Dread Lord's `AUav` (DataA1 0.2), the creep
  // twin `ACvp` (0.2, on the Overlord `nfov` and the Ice Revenant `nrvi`, both of which say
  // "Vampiric Aura" in their own Ubertip) and `AIav`, "ItemAuraVampiric" — Scourge Bone
  // Chimes, whose tooltip quotes `<AIav,DataA1,%>` (0.15). Each keeps its own number, they
  // share one buff group, and so they do not stack: "Does not stack with Vampiric Aura",
  // the chimes' own words. The default is `AUav`'s rank 1, this entry's own row.
  AUav: (lvl) => [{ kind: "lifesteal", value: d(lvl, 0, 0.2), meleeOnly: true }],
  AEah: (lvl) => [{ kind: "thorns", value: d(lvl, 0, 0.1) }], // Thorns — return melee damage
  Aakb: (lvl) => [{ kind: "damagePct", value: d(lvl, 0, 0.1) }], // War Drums (Kodo) — +attack damage
  // Disease Cloud (Abomination) — the one HOSTILE aura here. Its targs1 is
  // `ground,enemy,organic,neutral`, so unlike every entry above it lands on enemies, and
  // the world picks the side off those flags rather than a rule in the code. dataB is
  // "Damage per Second" (1) and dataA "Aura Duration" (120), the latter being why the
  // plague follows a unit that walks out of the cloud instead of ending at its edge.
  // And the disease is not dispellable — Liquipedia's notes on every Disease Cloud row: "Cannot
  // be removed via Mass Dispel and other such effects."
  Aapl: (lvl) => [{ kind: "dot", value: d(lvl, 1, 1), duration: d(lvl, 0, 120), undispellable: true }],
  // --- the two REGENERATION auras, and what a Fountain actually is -------------------
  //
  // A Fountain of Health (`nfoh`) and a Fountain of Mana (`nmoo`) carry no special code:
  // `Units\UnitAbilities.slk` gives them `Avul,ACnr` and `Avul,ANre`, and those two rows are
  // ordinary auras whose base codes are `Aoar` and `Aarm`. So a fountain is a building
  // standing inside its own aura, and implementing the aura is implementing the fountain.
  //
  // Both read the same pair of columns (`AbilityMetaData` useSpecific `Aoar,ACnr,Aabr` and
  // `ANre,Aarm`): DataA "Amount Regenerated" = 0.01 and DataB "Percentage" = 1 — one percent
  // of the target's MAXIMUM per second, inside 500. The same code is the Healing Ward's
  // (`Aoar` itself, at 2%) and the Marketplace statue's (`Aabr`, 0.4% over 700), so all three
  // land here together.
  //
  // Note what the flags do NOT say: `ground,air,organic,vuln,invu` names neither `friend` nor
  // `enemy`, and a fountain really does heal whoever stands in it — including the enemy army
  // camped on top of it. `organic` is the one restriction, which is the description's own
  // wording ("Regenerates the health of all non-mechanical units nearby"). The world reads
  // both off `targs1` rather than assuming an aura is friendly (see applyAuras).
  Aoar: (lvl) => [{ kind: "hpRegen", value: d(lvl, 0, 0.01), pctOfMax: d(lvl, 1, 1) !== 0 }],
  Aabr: (lvl) => [{ kind: "hpRegen", value: d(lvl, 0, 0.004), pctOfMax: d(lvl, 1, 1) !== 0 }],
  Aarm: (lvl) => [{ kind: "manaRegen", value: d(lvl, 0, 0.01), pctOfMax: d(lvl, 1, 1) !== 0 }],
  // Slow Aura (Tornado) — `Aasl`, on the Tornado the Naga Sea Witch summons. The same columns
  // as the Slow spell (`AbilityMetaData` useSpecific `Aslo,ACsw,AIos,Aasl`: DataA "Movement
  // Speed Reduction (%)", DataB "Attack Speed Reduction (%)"), but this row writes the
  // reduction NEGATIVE — DataA1 = -0.6, DataB1 = 0. `targs1` is
  // `air,ground,enemy,vuln,invu`: hostile (the world reads the side off the flags), and it
  // does reach flyers — "Tornado also slows air units, unlike Earthquake" (Liquipedia). 600.
  // The SIGN is the direction, and a map writes the other one: DotA's movement bonuses are this
  // row at +0.15, worn by the one who benefits (`A20O` under its Smoke of Deceit, "a 15% bonus
  // movement speed", and `A1F4` "Warcry - MS") — read by size alone they slowed him.
  Aasl: (lvl) => {
    const move = d(lvl, 0, -0.6);
    const attack = d(lvl, 1, 0);
    return move > 0 || (move === 0 && attack > 0)
      ? [{ kind: "haste", value: move, value2: Math.max(0, attack) }]
      : [{ kind: "slow", value: -move, value2: Math.abs(attack) }];
  },
};
