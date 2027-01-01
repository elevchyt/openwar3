import type { AbilityRegistry } from "../data/abilities";
import type { Command } from "../game/commands";
import { CREEP_PRESSED, type SimUnit, type SimWorld } from "../sim/world";
import { AiCaster, CAST_PERIOD, type CasterView } from "./casting";

/**
 * The spells a creep presses in ANSWER to somebody, at that somebody: [the chance at each blow that lands
 * on it or on a camp-mate, the chance as its camp turns on its first enemy].
 *
 * MEASURED on the original 1.30.4 client with the Creep Lab's `--blows` map (tools/creep-lab/README.md,
 * "What it showed"), which logs every blow as it lands. The cast goes out within 0.13 s of one, on the
 * unit that landed it: 18 of 19 Entangling Roots, 26 of 26 Firebolts, 13 of 13 Hurl Boulders, 43 of 56
 * Purges, and the other 13 Purges before any blow, at the first Footman to come up.
 *
 * The chance is counted over the blows that found the spell ready and CREEP_CAST_LOCK open, some 100 a
 * spell, so a figure is good to about a third of itself either way. Within that they are set so that the
 * lab's maps, played here, give each spell about the original's number of casts.
 */
const CREEP_ANSWERS: Record<string, readonly [blow: number, opening: number]> = {
  ANch: [0.36, 0], // Charm, of a body as whole as it wants (CREEP_AIMS_AT_LIFE)
  Aprg: [0.33, 0.5], // Purge
  AEsh: [0.3, 0], // Shadow Strike
  AOhw: [0.24, 0], // Healing Wave: at the blow, on whoever is hurt
  AHdr: [0.22, 0.75], // Life Drain
  AUfn: [0.18, 0], // Frost Nova
  AUsl: [0.17, 0.33], // Sleep
  Acyc: [0.16, 1], // Cyclone, of a body as whole as it wants
  AUcs: [0.14, 0.6], // Carrion Swarm, Crushing Wave
  AHtb: [0.14, 0], // Frost Bolt
  ACtb: [0.12, 0.6], // Hurl Boulder, which opens with it: CREEP_OPENERS
  AOsh: [0.12, 0.5], // Shockwave
  AOcl: [0.1, 0.33], // Chain Lightning
  AEer: [0.1, 0], // Entangling Roots
  ANfb: [0.1, 0], // Firebolt
  Acri: [0.08, 0], // Cripple, of a ranged unit (CREEP_AIMS_AT_RANGED)
  AUdc: [0.05, 0], // Death Coil
  Alsh: [0.3, 0.33], // Lightning Shield, where one stands touching two others and none of the camp
};

/**
 * …and the chance per blow until the caster has thrown its FIRST of the fight. "The Big Rock Golem
 * usually stuns you immediately when you startle him in the original" is the developer's observation, and
 * these two numbers (this one and the opening above) are set to it: nine times in ten the boulder is out by
 * the second blow. The lab's small maps did not show it (no boulder before a blow in 13), but its arenas
 * all woke together and shared one cast clock, which hides an opener; in its camps three boulders of 82 did
 * come before the fight's first swing. After the first, the measured chance.
 */
const CREEP_OPENERS: Record<string, number> = { ACtb: 0.6 };

/**
 * Seconds between any two of those casts by the map's creeps, ALL of them together: they share one clock,
 * wherever they stand. Of 1,285 such casts 18 came within 0.75 s of another creep's, where chance alone would
 * have put about 490, and with 45 fights going at once they came one a second, end to end.
 *
 * It is why the lab's first, crowded maps had each creep casting so seldom, and why a figure off one of
 * them says nothing about a camp fought by itself.
 */
const CREEP_CAST_LOCK = 1;
/** Pressed on a clock (CREEP_WAIT) and yet held to the same lock. */
const CREEP_LOCKED = new Set(["ANfd", "AEmb", "Arej"]);

/**
 * How long, on average, a creep leaves any OTHER spell it could press, in seconds, by base code: a roll of
 * the dice and not a delay, on the same client. An AUTOCAST (Slow, Bloodlust, Heal, Curse) does not wait
 * and is not here.
 *
 * Mostly ONE creep of each kind through eight fights (some 150 s of chances), so a figure is good to about
 * half itself either way; `RARE` is a spell that was not pressed at all in that time.
 */
const RARE = 200;
const CREEP_WAIT: Record<string, number> = {
  Arai: 15, // Raise Dead, an autocast by its row and rolled for like the rest (CREEP_PRESSED)
  Acan: 20, // Cannibalize
  Aroa: 3, // Roar: the first of each fight, and so in the camps (Autumn Leaves' Ice Wolves)
  Aply: 80, // Polymorph
  // Ensnare is the rarest press a camp has: 29 nets in 1,242 tests, with a Trapper or a Tiderunner in
  // two camps of five. On top of its own rule about whom it may go on (creepNetRefused).
  Aens: 110,
  // A Slam goes off the moment three stand round it (a 0.9 s wait in 45 of 52), so it is not rolled
  // for; nor are War Stomp and Howl of Terror, which behave the same.
  ACtc: 0,
  AOws: 0,
  ANht: 0,

  AHds: 2, // Divine Shield (CREEP_SHIELDS_EARLY)
  ACad: 0, // Animate Dead, once there are enough bodies (SimWorld.fullRaise)
  AEfn: 3, // Force of Nature
  ANfd: 3, // Finger of Pain
  // Devour, timed to the FIRST swallow of each fight (a full belly takes no second): the dragons, the
  // Salamander Lord and the Storm Wyrm 43 times in 780 s, the Kodo Beast 13 times in 108.
  ACdv: 17,
  Adev: 8,
  Atau: 3, // Taunt
  ANpa: 3, // Parasite, once somebody is hurt enough for it (CREEP_AIMS_AT_LIFE)
  AOsf: 5, // Feral Spirit
  AOwd: 7, // Spawn Tentacle
  Auhf: 12, // Unholy Frenzy
  AHwe: 18, // Summon Sea Elemental
  ANwm: 21, // Summon Prawns
  ANfl: 26, // Forked Lightning
  Ahwd: 28, // Healing Ward
  ACbf: 30, // Breath of Frost
  ANin: 47, // Inferno
  AEmb: 1, // Mana Burn: as soon as it was ready, six times in six, with a Sorceress to burn
  AEim: 65, // Immolation
  Apos: 50, // Possession, timed as Devour is: the Ghost's 9 in 440 s
  AOhx: 77, // Hex
  Arej: 15, // Rejuvenation, once hurt enough (CREEP_AIMS_AT_LIFE)
  ANsi: 175, // Silence
  AHbz: 185, // Blizzard
  AIdc: RARE, // Ray of Disruption
  ANbf: RARE, // Breath of Fire
  ANmo: RARE, // Monsoon
  ANms: RARE, // Mana Shield
  ANrf: RARE, // Rain of Fire
  Advm: RARE, // Devour Magic: never by a creep, four times by a Destroyer with something to eat
  Aams: RARE, // Anti-magic Shell: Sylvanas and a Banshee with it researched, neither ever
  Aivs: RARE, // Invisibility
  Afla: RARE, // Flare
  Amfl: RARE, // Mana Flare
  Amls: RARE, // Aerial Shackles
};
/** Anything the lab has not timed: the middle of the table above. */
const CREEP_WAIT_DEFAULT = 30;

/**
 * The share of its life a body must have LEFT for the spell to go on it, [least, most]. Both logs
 * together: 24 Parasites, all on somebody between 14 and 35 % (it is the dying who hatch one); 14
 * Cyclones, none under 87 %; 12 Charms, none under 92 %. The racial units played as creeps say the same of
 * the first two (11 Parasites at 18-30 %, 28 Cyclones at 95-100 %), and a Druid of the Claw's
 * Rejuvenation came six times, always on itself at 18-31 %.
 */
const CREEP_AIMS_AT_LIFE: Record<string, readonly [number, number]> = {
  ANpa: [0, 0.35],
  Acyc: [0.85, 1],
  ANch: [0.9, 1],
  Arej: [0, 0.35],
};

/** Never on a melee body. Every log together has 24 Cripples, on Riflemen, Sorceresses and Gryphon Riders,
 *  and none on a Footman, though 123 Footmen's blows found it ready: a Purge's rule the other way round. */
const CREEP_AIMS_AT_RANGED = new Set(["Acri"]);

/**
 * The spells a creep WALKS UP to use, looking for its victim as far as it looks for a fight and not
 * only within the row's own range. Devour reaches 100 (`Rng1`) and everything that has it spits or
 * throws from 500, so by the row alone it is never close enough: in the original's log the order goes
 * out 0.3 to 1.7 s before the swallow, a flight of some 100 to 500 units. The Ghost's Possession is the
 * same: it reaches 200, the Ghost shoots from 400, and the order came up to a second before the cast.
 */
const CREEP_WALKS_UP = new Set(["Adev", "ACdv", "Apos"]);

/** The waves want THREE bodies from a creep, where the melee AI's thread says two: none of the 35
 *  Shockwaves and Carrion Swarms in the same log had fewer about its target, and warcraft-gym has
 *  three for the Ogre Lord. */
const CREEP_QUORUM: Record<string, number> = {
  AOsh: 3,
  AUcs: 3,
  // War Stomp and Howl of Terror: with one or two Footmen on the caster neither went off once in six
  // tests, and with three or more each did within about a second, as a Slam does.
  AOws: 3,
  ANht: 3,
  // Roar wants a mate to hear it, the caster being the other one: the Dire Wolf and the Sasquatch Oracle
  // roared in 37 of 38 fights with a mate beside them, and in neither of the two fought alone.
  Aroa: 2,
};

/** The Bandit Lord's Divine Shield does not wait to be hit, as the melee AI's thread has a hero's do:
 *  it went up in all 40 fights, at full life, two seconds in, whoever the party was hitting. */
const CREEP_SHIELDS_EARLY = new Set(["AHds"]);

/**
 * When the map's OWN creeps press their buttons.
 *
 * Neutral Hostile has no script either — `Scripts\*.ai` are the four races' — and its casting
 * is the same `heroAbility`-object behaviour in `Game.dll` that the computer players' is (see
 * src/ai/casting.ts for where the rules come from). What the creeps add is not a different
 * chooser but a different GATE, and it is the one every player has felt: a creep camp does
 * nothing at all until it is in a fight. A Harpy Queen at rest does not Cyclone the Peasant
 * walking past her at 700 range, a Satyr Trickster does not Purge the Footman skirting his camp,
 * the Ogre Magi does not stand at home Bloodlusting his Ogres for something to do. Once the camp
 * is roused (SimWorld.creepInFight — it or a camp-mate is on somebody), the caster fights with
 * everything on its card exactly as a computer's would.
 *
 * Two halves, both the sim's machinery and neither a second copy of it:
 *
 *  * AUTOCASTS are armed and left to `SimWorld.tickAutocast`, which is also the creep's own
 *    "Heal the camp-mate who is hurt" out of combat. The `auto` column of `UnitAbilities.slk`
 *    already arms the Ogre Magi's Bloodlust, the Geomancer's Slow and the Troll Priest's Heal
 *    at birth (now that it is read as the base code it names — see `autoArmed`); arming the
 *    rest here is the thread's "their autocast doesn't have to be enabled for AIs", and it is
 *    what puts the frost on a Skeletal Marksman's arrows and the fire on a Burning Archer's.
 *  * DELIBERATE casts — Cyclone, Shockwave, War Stomp, Chain Lightning, Frost Nova, Ensnare,
 *    Raise Dead — are `AiCaster.tryCast` with the creep view, once the fight is on: most in answer to a
 *    blow (CREEP_ANSWERS), the rest each left for a while nobody can call (CREEP_WAIT).
 *
 * Everything leaves through the sim's own `issueCast`, gated by `castUseError`/`castError` as
 * a click is, so a creep can no more cast through magic immunity than a player can. It runs on
 * the authority's machine only (RtsController.tick's authority branch), like the melee AI.
 */
export class CreepCaster {
  private readonly caster: AiCaster;
  private readonly view: CreepView;
  private clock = 0;

  /** Press at the first chance instead of rolling for it (CREEP_WAIT): for a test of WHEN and on
   *  WHOM a spell may go, which is a different question from how long the creep leaves it. */
  set eager(on: boolean) {
    this.view.eager = on;
  }

  constructor(world: SimWorld, abilities: AbilityRegistry) {
    this.view = new CreepView(world, abilities);
    this.caster = new AiCaster(this.view);
  }

  /** Casters that have thrown their opener in the fight they are in (CREEP_OPENERS). */
  private opened = new Set<number>();

  tick(dt: number): void {
    this.view.lock = Math.max(0, this.view.lock - dt);
    this.answerProvoked();
    this.clock += dt;
    if (this.clock < CAST_PERIOD) return;
    this.clock -= CAST_PERIOD;
    // Somebody to speak for the camps: `hostile` is a per-pair question in the sim and the
    // view answers it for the whole neutral side through one live creep. No creep, no pass.
    this.view.rep = null;
    for (const u of this.view.world.units.values()) {
      if (u.isCreep && u.hp > 0) {
        this.view.rep = u;
        break;
      }
    }
    for (const id of this.opened) {
      const u = this.view.world.units.get(id);
      if (!u || u.hp <= 0 || !this.view.world.creepInFight(u)) this.opened.delete(id);
    }
    if (!this.view.rep) return;
    this.caster.pass();
    this.sappers();
  }

  /** Let the camp of whoever was struck, or has just turned on somebody, answer it (CREEP_ANSWERS). */
  private answerProvoked(): void {
    const { world } = this.view;
    if (this.view.eager) return;
    for (const { by, on, blow } of world.creepProvoked) {
      if (this.view.lock > 0) return;
      const foe = world.units.get(by);
      const struck = world.units.get(on);
      if (!foe || foe.hp <= 0 || !struck) continue;
      for (const u of world.units.values()) {
        if (!u.isCreep || u.hp <= 0 || u.asleep || !u.abilities.some((a) => CREEP_ANSWERS[a.code])) continue;
        if (!world.creepOfCamp(u, struck)) continue;
        for (const ab of u.abilities) {
          const opener = blow && !this.opened.has(u.id) ? CREEP_OPENERS[ab.code] : undefined;
          const chance = opener ?? CREEP_ANSWERS[ab.code]?.[blow ? 0 : 1];
          if (!chance || ab.level < 1 || ab.cooldownLeft > 0 || world.creepDice() >= chance) continue;
          this.view.rep = struck;
          this.view.answering = true;
          const cast = this.caster.answer(u, ab.code, foe);
          this.view.answering = false;
          if (cast && CREEP_OPENERS[ab.code]) this.opened.add(u.id);
          if (cast) return; // …and the lock is on (CreepView.order)
        }
      }
    }
  }

  /** Kaboom! is a creep Sapper's whole attack, so it is pressed as an attack is: at whoever comes
   *  inside its acquisition, fight or no fight (SimWorld.sapperPrey). */
  private sappers(): void {
    const world = this.view.world;
    for (const u of [...world.units.values()]) {
      const t = world.sapperPrey(u);
      if (t) this.view.order({ c: "cast", unitId: u.id, code: "Asds", targetId: t.id, x: 0, y: 0, queued: false });
    }
  }
}

/** The neutral side, as `AiCaster` wants to see a player. */
export class CreepView implements CasterView {
  /** Every map-placed creep is owner -1 (see jassOwnerOf), which is the "player" the caster
   *  groups its own units by. Neutral PASSIVE units share the slot and pass through `pass()`
   *  as "own" too, harmlessly: a shop is a building (`canAct` refuses it) and a critter has no
   *  card, and neither is `isCreep` so `engaged` never lets one press anything. */
  readonly player = -1;
  rep: SimUnit | null = null;
  eager = false;
  /** Seconds until a creep may cast again, whichever it is (CREEP_CAST_LOCK). */
  lock = 0;
  /** The cast being chosen answers a blow, and its dice have been rolled (CreepCaster.answerProvoked). */
  answering = false;

  constructor(readonly world: SimWorld, private readonly abilities: AbilityRegistry) {}

  def(abilityId: string) {
    return this.abilities.get(abilityId);
  }

  /** A foe of the creeps: the sim's own directed `hostile`, asked from a live creep — so a
   *  player a map has set NEUTRAL toward Neutral Hostile (Rise of the Naga does, for its
   *  villagers) is not one, and a Goblin Merchant never is. */
  hostile(u: SimUnit): boolean {
    return this.rep !== null && u.owner !== -1 && this.world.hostile(this.rep, u);
  }

  /** A creep's mana is spent in a fight and nowhere else — and a creep's alone. A neutral
   *  unit the map made under a script is nobody's soldier either, but it is not a creep, and
   *  what it does with its buttons is the map's business. */
  engaged(u: SimUnit): boolean {
    return u.isCreep && !u.asleep && !u.returning && this.world.creepInFight(u);
  }

  /** A trapper nets what ARRIVES at its camp's fight, never what is already in it — warcraft3.info
   *  176, kept by the sim (SimWorld.creepNetRefused) because the autocast search asks it too.
   *  And a Purge goes on somebody FIGHTING the camp (SimWorld.creepPurgeRefused), a few others on a body
   *  as hurt, or as whole, as they want it (CREEP_AIMS_AT_LIFE). */
  refuses(u: SimUnit, code: string, t: SimUnit): boolean {
    const life = CREEP_AIMS_AT_LIFE[code];
    if (life && (t.hp < life[0] * t.maxHp || t.hp > life[1] * t.maxHp)) return true;
    if (CREEP_AIMS_AT_RANGED.has(code) && !t.weapon?.ranged) return true;
    return this.world.creepNetRefused(u, code, t) || this.world.creepPurgeRefused(u, code, t);
  }

  /** Not yet: see CREEP_ANSWERS and CREEP_WAIT. Drawn from the world's own stream, so a replay and a saved game
   *  roll the same. */
  hesitates(u: SimUnit, code: string): boolean {
    // Animate Dead waits for all the bodies it can raise, six. The lab laid four at the start of a fight and
    // two more at 2.0 s: it went off at the sixth in all eight, and never over four or five in any other.
    if (code === "ACad" && !this.world.fullRaise(u, code)) return true;
    // Possession, which spends the caster's own body, is for the Ghost, who has nothing else to cast. The Wraith
    // has Curse beside it and never possessed anybody in 14 fights, with the mana for it all along.
    if (code === "Apos" && u.abilities.some((a) => a.code !== "Apos")) return true;
    if (this.eager || this.answering) return false;
    if (CREEP_ANSWERS[code] || (this.lock > 0 && CREEP_LOCKED.has(code))) return true;
    const wait = CREEP_WAIT[code] ?? CREEP_WAIT_DEFAULT;
    return wait > 0 && this.world.creepDice() < Math.exp(-CAST_PERIOD / wait);
  }

  reach(u: SimUnit, code: string, castRange: number): number {
    return CREEP_WALKS_UP.has(code) ? Math.max(castRange, u.weapon?.acquire ?? 0) : castRange;
  }

  early(code: string): boolean {
    return CREEP_SHIELDS_EARLY.has(code);
  }

  quorum(code: string): number | undefined {
    return CREEP_QUORUM[code];
  }

  byHand(u: SimUnit, code: string): boolean {
    return u.isCreep && CREEP_PRESSED.has(code);
  }

  order(cmd: Command): boolean {
    switch (cmd.c) {
      case "cast": {
        const cast = this.world.issueCast(cmd.unitId, cmd.code, cmd.targetId, cmd.x, cmd.y);
        if (cast && (CREEP_ANSWERS[cmd.code] || CREEP_LOCKED.has(cmd.code))) this.lock = CREEP_CAST_LOCK;
        return cast;
      }
      case "autocast":
        return cmd.arm ? this.world.armAutocast(cmd.unitId, cmd.code) : this.world.toggleAutocast(cmd.unitId, cmd.code);
      default:
        return false;
    }
  }
}
