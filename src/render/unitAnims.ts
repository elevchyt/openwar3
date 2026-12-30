import type { RenderUnit } from "../game/renderUnit";

// Animation RESOLUTION: which of a model's sequences a unit should be playing, and how
// fast. Pure CLIENT (docs/multiplayer.md Phase B) — a headless authority runs the same
// match without ever asking these questions, because nothing here feeds back into game
// state. Every function is a pure function of its arguments; the only mutation is
// `setAnimRate`, which writes the rate it computed onto the instance it was handed.
//
// The unit parameter is `RenderUnit`, not `SimUnit` (Phase E item 10c-2b): a client draws
// the snapshot it was SENT, so the picker has to answer the same for a `UnitSnapshot` as for
// the `SimUnit` the host holds. Typing it against the sim struct was never a requirement of
// this file — it was just what the first caller happened to have.
//
// Kept out of `rts.ts` so the sequence-name matching (which is most of the volume, and
// all of the WC3 archaeology) can be read on its own.

/** The mdx-m3-viewer bits `seqDuration` needs — an instance's model sequence list. */
export interface SeqSource {
  model: { sequences: Array<{ name: string; interval?: ArrayLike<number> }> };
}

/** What `setAnimRate` and `walkAnim` read off a render entry. The controller's `Entry`
 *  satisfies this structurally; narrowed so this file needs no render record of its own. */
export interface AnimEntry {
  unit: { instance: { timeScale: number } };
  anims: AnimSet;
  timeScale: number;
  curRate: number;
  animWalkSpeed: number;
  animRunSpeed: number;
  baseScale: number;
}

// Resolved animation-sequence indices for a unit. Worker carry/chop variants
// fall back to the base clip when a model lacks them.
export interface AnimSet {
  stand: number;
  standVariants: number[]; // all plain idle stands ("Stand"/"Stand - N"); the idle draws among them (drawVariant)
  walk: number;
  /** "Walk Fast" — the second gait a handful of models author (Kodo Beast, Pit Lord, the
   *  dragon spawns). -1 when absent, which is the overwhelmingly common case. Picked over
   *  `walk` once the unit's speed passes the midpoint of the two gaits; see walkAnim(). */
  walkFast: number;
  attack: number;
  attackVariants: number[]; // empty-handed combat-attack clips; a random one plays per swing
  attackGold: number[]; // "Attack Gold" — the swing while carrying gold (fallback: base attack)
  attackLumber: number[]; // "Attack Lumber" — the swing while carrying lumber (fallback: base attack)
  /** "Attack Slam" — the big strike a proc'd swing shows (SimUnit.swingSlam: a Critical
   *  Strike, or the blow that breaks Wind Walk). -1 when the model authors none, which is
   *  most of them — only units with a proc-on-attack passive carry one. */
  attackSlam: number;
  /** "Attack Spell" — the swing an ABILITY's attack is struck with (SimUnit.swingSpell): the
   *  Chimaera's Corrosive Breath at a building. -1 if the model authors none, and the plain
   *  swing then serves. */
  attackSpell: number;
  /** "Stand Ready" — the ALERT stance a unit holds BETWEEN swings: the Grunt's raised axe,
   *  the Dreadlord's crouch. -1 when the model authors none, which most of the flyers do not
   *  (WyvernRider, Gargoyle, GryphonRider, Hippogryph, Chimaera, BatTroll all go Stand ·
   *  Walk · Attack · Death with no ready pose), and then the plain `stand` is the stance.
   *  Never left to hold the attack clip's last frame — see the attacking branch of
   *  RtsController's tick, where a swing clip that has ENDED hands over to this. */
  standReady: number;
  /** "Stand Ready Gold" / "Stand Ready Lumber" — the same alert stance with the load still in
   *  hand. Ghoul.mdx authors "Stand Ready Lumber" beside its "Attack Lumber", and a loaded Ghoul
   *  in a fight is ONE pose set: swing with the log, stand between swings with the log. Falls
   *  back to `standReady` for a model with no carry stance. */
  standReadyGold: number;
  standReadyLumber: number;
  death: number;
  /** "Death Spell" — how a unit that blows ITSELF up goes: the whole explosion is in the clip
   *  (BatTroll.mdx, GoblinSapper.mdx). -1 on a model without one. */
  deathSpell: number;
  standGold: number;
  walkGold: number;
  standLumber: number;
  walkLumber: number;
  chopLumber: number; // "Attack Lumber" — the chopping swing
  /** "Stand Work" — a BUILDING's production pose (the Blacksmith hammering, the Ancient of
   *  Lore stirring). -1 when the model authors none, and that -1 is the answer rather than a
   *  gap: most structures have no work clip and simply keep standing.
   *
   *  Distinct from `build` because the OTHER form's clip must never be borrowed. The Ancients
   *  author their production pose as "Stand Work Alternate" — they train only while planted —
   *  and applyAnimProps has already renamed it to a plain "Stand Work" when the alternate
   *  props are on. So a name that still says "alternate" by the time it reaches here belongs
   *  to the form the unit is NOT in: an uprooted Ancient (whose queue is halted, not
   *  cancelled) was standing in the planted tree's working pose while it walked. */
  standWork: number;
  /** "Stand Work Gold" — a worker MINING, in place. Exactly one unit in the game authors it,
   *  and its clip list is the argument for the whole Undead economy:
   *
   *      Acolyte.mdx: Stand · Stand 2 · Walk · Attack · **Stand Work Gold** · Death · Decay …
   *
   *  There is no "Stand Gold" and no "Walk Gold" — an Acolyte never CARRIES gold, so no pose
   *  for carrying it was ever drawn — and in their place is one clip for kneeling at a mine
   *  and working it where it stands. -1 for everyone else, including the Peasant and Peon,
   *  whose mining happens out of sight inside the shaft and needs no pose at all. */
  standWorkGold: number;
  /** "Stand Work First" … "Stand Work Fifth", indexed by CREW SIZE (slot 0 unused, -1 where
   *  the model has no such clip). One model in the game authors them, and it authors them as
   *  the whole of its occupied look:
   *
   *      EntangledGoldMine.mdx: Birth · Stand Work Fifth · Stand Work Fourth · Stand Work Second
   *                             · Stand Work First · Stand Work Third · Stand · Death · Decay
   *
   *  — the roots glow with one wisp per ordinal, and a mine with nobody in it is the plain
   *  "Stand". The ordinals are TIER tokens to `applyAnimProps`, but the mine carries no
   *  Animprops (NightElfUnitFunc.txt [egol] has only `Attachmentanimprops`), so they reach here
   *  unrenamed; a clip must name exactly stand + work + one ordinal, which keeps a tiered
   *  building's "Stand Work Upgrade First" out. Empty for every other model. */
  standWorkCrew: number[];
  build: number; // a WORKER's hammering pose: its "Stand Work", else its attack swing
  decayFlesh: number; // corpse decay — flesh rots (heroes lack this)
  decayBone: number; // corpse decay — bones linger, then vanish
  /** "Dissipate" — the body going, rather than rotting. A HERO's model authors this and no
   *  decay clips at all, which is the art saying what the rules say: a hero leaves no remains
   *  (issue #126). Summons and a few creeps author one too. -1 when the model has none. */
  dissipate: number;
  /** "Morph" — the clip a unit plays while CHANGING form. -1 for almost everything; the
   *  Ancients author it as a pair, and which of the pair this index lands on depends on the
   *  animProps the set was built with. A form's Morph is the clip it plays to LEAVE that
   *  form: under `alternate` the renamed "Morph Alternate" is the planted Ancient hauling
   *  its roots up, and the plain set's "Morph" is the walking one settling back down. So the
   *  transition is read off the state being moved FROM (see RtsController.applyFormAnims). */
  morph: number;
  seqNames: string[]; // raw sequence names (for cast-animation tag matching)
  /** Parallel to `seqNames`: true for the clips that carried this unit's OWN state props
   *  (`alternate`/`alternateex` — `mine` in applyAnimProps). Under a two-form model's other half, the untokened clips left visible are
   *  the FIRST form's body, so a cast asks these first (RtsController.playCastAnim). */
  seqMine: boolean[];
}

// The `Animprops` tokens that select a tiered building's LOOK. A tiered structure is a single
// model carrying every tier as sequences — TownHall.mdx holds "Stand" (Town Hall), "Stand
// Upgrade First" (Keep) and "Stand Upgrade Second" (Castle); HumanTower.mdx holds the Scout,
// Guard, Cannon and Arcane towers the same way — and the unit's Animprops name its own set.
// This is the whole closed vocabulary used for tiers across the real game data.
//
// `swim` is also an Animprops but is STATE, not identity (a unit plays it only in deep water), so
// it is not a tier: the plain pickers exclude swim clips outright (issue #38), and an amphibious
// unit out in deep water wears them as a POSE (RtsController.swimPoses, scriptAnimTags). `alternate`/`alternateex`, HOWEVER, when they sit in a unit's OWN static Animprops,
// name that unit's PERMANENT alternate look: the Troll Berserker (otbk, Animprops=alternate) is
// the Headhunter model's alternate animation set. So they ARE identity here, handled just like a
// tier — the picker sees the "* Alternate" clips renamed to their base action.
const TIER_PROPS = new Set(["upgrade", "first", "second", "third", "fourth", "fifth", "alternate", "alternateex"]);

/** The two props that mean "the other HALF of a two-state model" rather than "a tier". The
 *  difference matters when picking a stand: an alternate half is a COMPLETE set of poses for a
 *  form the unit is genuinely in (planted / burrowed / Avatar), so a plain clip left over from
 *  the other half is never a legitimate fallback for it. A tier's clips are not like that —
 *  Death and Decay routinely have no per-tier variant and every tier shares one. */
const STATE_PROPS = new Set(["alternate", "alternateex"]);

/** A sequence name as `applyAnimProps` hands it back: `mine` marks the clips that carried the
 *  unit's OWN tier/state props and were renamed to their base action, which is what lets a
 *  lookup tell "the form I am in" from "what is left of the other one". */
export interface PropSeq {
  name: string;
  mine?: boolean;
}

/** Rewrite the sequence names a unit is ALLOWED to see, so every lookup below can stay
 *  tier-blind: a tiered unit's own clips are renamed to their base action ("Stand Upgrade
 *  First" simply becomes the Keep's "Stand"), and clips belonging to other tiers are blanked
 *  so nothing can match them. Indices are preserved throughout — they index the live model's
 *  sequence array — and an untiered unit gets its list back untouched.
 *
 *  Three things about real WC3 sequence names make this fiddlier than it sounds, all of them
 *  visible in HumanTower.mdx (the Scout/Guard/Cannon/Arcane towers are one model):
 *
 *    "Stand Ready Attack"                 the Scout Tower — no tier tokens at all
 *    "Stand Upgrade First Ready Attack"   the Guard Tower
 *    "Attack Stand  Ready Upgrade Second" the Cannon Tower — tokens REORDERED, double space
 *    "Stand Upgrade Third Attack Ready"   the Arcane Tower — reordered again
 *    "Birth Upgrade First Second third"   ONE birth clip SHARED by all three upgraded tiers
 *
 *  So: (1) a clip is mine when my tier tokens are all present in it — a superset test, which is
 *  what lets the shared "First Second third" birth serve the Guard, Cannon and Arcane towers
 *  alike; (2) a clip with no tier tokens stays available as a fallback (Death and Decay have no
 *  per-tier variant, so every tier shares them); and (3) that fallback is blanked only when my
 *  tier has its own version of the same action — compared as an unordered SET of base tokens,
 *  because "Stand Ready Attack" and "Stand Upgrade Third Attack Ready" name the same action in
 *  a different word order, and an order-sensitive test leaves the Arcane Tower wearing the
 *  Scout Tower's model.
 *
 *  **The BASE tier carries no props at all, and that is a tier, not "no opinion".** `hwtw` (the
 *  Scout Tower) has no `Animprops` line in HumanUnitFunc.txt — nor do `htow` (Town Hall), `ugol`
 *  (Necropolis) or every other rank-1 structure — because its clips are the ones authored
 *  without tokens. This function used to read an empty prop list as "nothing to filter" and hand
 *  the list back untouched, which let the base tier see EVERY OTHER tier's clips. It is the same
 *  bug the tiered case exists to prevent, just at rank 1, and the towers are where it shows:
 *  HumanTower.mdx authors no plain "Attack" anywhere, so the swing picker falls through to its
 *  loose "name contains attack" match and a Scout Tower drew all four of
 *
 *      "Stand Ready Attack" · "Stand Upgrade First Ready Attack"
 *      "Attack Stand  Ready Upgrade Second" · "Stand Upgrade Third Attack Ready"
 *
 *  into one swing pool and rolled a random one per shot — visibly popping into the Guard, Cannon
 *  and Arcane towers and back for the length of every attack. (Reported on Azure Tower Defense,
 *  whose "Azure Guard Tower" is a `hwtw` override, but the stock Scout Tower does it too.)
 *
 *  An empty `tier` therefore filters too, by the mirror of the rule the tiered branch already
 *  uses: a propped clip is somebody else's when the base tier has its own clip for that same
 *  action, and is kept when it has none (a base tier with no stand at all is never the answer —
 *  see the branch below for the three models that turn on it). The towers land on ONE swing,
 *  which is their own stand clip, and `rts.ts` already knows what to do with that (see its
 *  `standAttack` branch: keep looping the ready pose rather than re-trigger it per shot). */
export function applyAnimProps(seqs: Array<{ name: string }>, animProps: string[] = []): Array<PropSeq> {
  const BLANK = "(none)"; // matches none of the sequence patterns below
  const tokens = (n: string) => n.toLowerCase().split(/[\s\-_]+/).filter(Boolean);
  const propsOf = (n: string) => tokens(n).filter((t) => TIER_PROPS.has(t));
  // `alternateex` is what UnitFunc gives the MORPHED half of a two-form unit — the Druid of
  // the Claw's bear (`edcm`), the Druid of the Talon's crow (`edtm`), Metamorphosis' demon
  // (`Edmm`) — and the WORLD models spell their clips with the plain token only ("Stand
  // Alternate", "Attack Alternate - 2", "Morph Alternate"; not one of them says AlternateEx).
  // Only the PORTRAIT busts spell both ("Portrait Alternate AlternateEx - 1"). Asked of the
  // world model as written, the superset test below could match nothing, every alternate
  // clip was blanked and the bear stood in the night elf's poses. So where a model spells no
  // `alternateex` at all, the prop means `alternate` — the reading its author had — and where
  // it does (the busts) it keeps its own name and its own clips.
  const spellsEx = seqs.some((s) => propsOf(s.name).includes("alternateex"));
  const tier = [...new Set(animProps.filter((p) => TIER_PROPS.has(p)).map((p) => (p === "alternateex" && !spellsEx ? "alternate" : p)))];
  // Original order kept. A clip whose only action word is READY is the stand's alert pose
  // with its "Stand" left off — HeroMountainKing.mdx spells its Avatar half with the state word
  // FIRST ("Alternate Stand - 1", "Alternate Walk") and that one clip as "Alternate Ready",
  // the twin of its plain "Stand Ready". Read as a bare "ready" it named no action anything
  // asks for, and the plain stance survived beside it as the giant's ready pose.
  const baseOf = (n: string) => {
    const b = tokens(n).filter((t) => !TIER_PROPS.has(t));
    return b.length && b.every((t) => t === "ready" || /^\d+$/.test(t)) ? ["stand", ...b] : b;
  };
  // The ACTION a clip names, for override matching: base tokens minus the identity props AND the
  // numeric variant suffix, compared unordered. Dropping the number is what lets the alternate
  // "Stand Alternate - 1/2/3" override the plain "Stand"/"Stand - 2" (same action, different
  // numbering) — without it the Berserker kept falling back to the Headhunter's non-alt stand.
  const baseKey = (n: string) => baseOf(n).filter((t) => !/^\d+$/.test(t)).sort().join(" ");
  // A STATE prop is EXCLUSIVE, where a tier prop is inclusive, and conflating the two is the
  // Tree of Ages bug. `isMine` is a superset test — "my tokens are all present" — which is
  // exactly right for tiers: "Birth Upgrade First Second third" serves the Guard, Cannon and
  // Arcane towers at once. But a Tree of Ages walks around carrying `upgrade,first`, and
  // TreeOfLife.mdx names BOTH of its stands with the same tier tokens:
  //
  //     "Stand Upgrade First Second"            the walking form
  //     "Stand Alternate Upgrade First Second"  the planted one
  //
  // — so the superset test claimed both, both were renamed to a plain "Stand", and an uprooted
  // Tree of Ages fidgeted between its walking pose and its planted one. The two halves of a
  // two-state model are mutually exclusive by definition: a clip carrying a state prop I do
  // not have is the OTHER form's, whatever else it carries.
  const wantState = tier.filter((t) => STATE_PROPS.has(t));
  /** A clip carrying STATE props and none of mine is the OTHER half of the model, always. One
   *  that spells both is either's: the bust of the Headhunter names its Berserker half "Portrait
   *  Alternate AlternateEx" and the Berserker (`[otbk] Animprops=alternate`) is the only unit that
   *  wears it, so asked for every state a clip names, the Berserker had the Headhunter's face. */
  const foreignState = (n: string) => {
    const states = propsOf(n).filter((t) => STATE_PROPS.has(t));
    return states.length > 0 && !states.some((t) => wantState.includes(t));
  };
  const isMine = (n: string) => {
    const p = propsOf(n);
    if (foreignState(n)) return false;
    return tier.length > 0 && p.length > 0 && tier.every((t) => p.includes(t));
  };
  // The BASE tier (no props of its own — see the header). It owns the UNTOKENED clips, so a
  // propped clip is another tier's… but only when the base actually HAS its own version of that
  // action, which is where a blanket blank goes wrong. Three of the models say so outright:
  //
  //     TreeofLife.mdx  →  "Stand Upgrade First Second"   is the ONLY non-alternate stand
  //     Furbolg.mdx     →  "Attack upgrade"               is the ONLY swing (no plain "Attack")
  //     EntangledGoldMine.mdx → "Stand Work First…Fifth"  is the whole work set
  //
  // Blanking those leaves a Tree of Life with no stand at all and sends every furbolg into its
  // "Attack spell" cast at each blow. WC3 degrades the other way: the props narrow a choice, and
  // where they would leave the base tier with nothing they are simply not decisive. So the test
  // is the mirror of the tiered branch's `overridden` — a propped clip loses to a prop-free clip
  // naming the SAME action (same unordered base tokens), and survives when there is none.
  //
  // That is exactly enough to settle the towers: HumanTower.mdx's other three tiers all reduce
  // to "attack ready stand", the same action as the Scout Tower's own "Stand Ready Attack", so
  // all three lose it and the base tower is left holding only its own clip.
  if (!tier.length) {
    const ownActions = new Set(seqs.filter((s) => !propsOf(s.name).length).map((s) => baseKey(s.name)));
    return seqs.map((s) => {
      if (!propsOf(s.name).length) return s;
      if (foreignState(s.name)) return { name: BLANK }; // the other half of the model
      return ownActions.has(baseKey(s.name)) ? { name: BLANK } : s;
    });
  }
  // …and the mirror of that: a clip carrying my STATE and NO tier token is the half I am in,
  // shared by every tier. A tier's clips routinely have no per-tier variant (the header's
  // "Death and Decay"), and a two-state model's alternate half is no different — TreeofLife.mdx
  // is one file for all three trees and authors the planted tree's
  //
  //     "ATTACK ALTERNATE" · "Morph Alternate" · "Death Alternate" · "Birth Alternate" · "Decay Alternate"
  //
  // with no tier tokens at all, because the Tree of Ages and of Eternity plant, swing, uproot
  // and die exactly as the Tree of Life does. The superset test above cannot see them for a
  // Tree of Ages (it asks for `upgrade`+`first` as well), so they were blanked and a planted
  // Tree of Ages swung its WALKING "Attack", uprooted with the walker's "Morph" and died its
  // walking death. So they rank between a fully-mine clip and an untokened one: kept (and
  // renamed) unless a clip carrying my tier as well names the same action, and overriding the
  // untokened clip for it.
  const wantTier = tier.filter((t) => !STATE_PROPS.has(t));
  const stateShared = (n: string) => {
    if (!wantState.length || !wantTier.length || foreignState(n)) return false;
    const p = propsOf(n);
    return wantState.every((t) => p.includes(t)) && p.every((t) => STATE_PROPS.has(t));
  };
  const rank = (n: string) => (isMine(n) ? 2 : stateShared(n) ? 1 : propsOf(n).length ? -1 : 0);
  const outranked = (n: string, r: number) => seqs.some((o) => rank(o.name) > r && baseKey(o.name) === baseKey(n));
  return seqs.map((s) => {
    const r = rank(s.name);
    if (r === 2) return { name: baseOf(s.name).join(" "), mine: true };
    if (r < 0) return { name: BLANK }; // some other tier's clip
    // A state-shared or tier-less clip: kept unless something closer to me names this same action.
    if (outranked(s.name, r)) return { name: BLANK };
    return r === 1 ? { name: baseOf(s.name).join(" "), mine: true } : s;
  });
}

/** The animProps a unit should be RENDERED with right now — its static ones from UnitFunc,
 *  plus `alternate` while it is showing the other half of its model (SimUnit.altModel).
 *
 *  These are the cases where the alternate set is a STATE rather than an identity. For the
 *  Troll Berserker the props sit in its own UnitFunc row and never change; a rooted Ancient
 *  and a burrowed Crypt Fiend carry no Animprops at all, and it is the ABILITY that decides
 *  which half of the model they wear, moment to moment.
 *
 *  Which half is which is settled by AncientOfWar.mdx's own sequence list, and it is the
 *  reverse of the obvious guess: the PLAIN clips are the walking form ("Walk" has no alternate
 *  twin — only the uprooted Ancient walks) and the ALTERNATE ones are the planted tree, which
 *  is why the training pose is "stand work alternate" — an Ancient trains only while planted.
 *  A rooted Ancient therefore renders `alternate`, and uprooting takes the props away. Getting
 *  this backwards renders a planted Ancient in its walker pose, which is what it did before
 *  this existed (the Ancients carry NO static Animprops, so nothing chose for them).
 *
 *  Verified on the Ancient of War, and the other three growing Ancients plus the Trees follow
 *  the same naming. AncientProtector.mdx is the one I am NOT sure of: it has no "work" clip to
 *  settle it, and its alternate stand is "Stand Walk Alternate" — a name that reads like the
 *  MOBILE form, which would make its two sets the other way round. In practice the mapping
 *  barely reaches it: with no plain "* Alternate" stand to match, its rooted stand falls back
 *  to the same "Stand" it used before this function existed, so only its attack clip can be
 *  affected. Left as-is rather than special-cased on a guess; wants a look at the real client. */
/**
 * What a SCRIPT's animation tags do to a unit's clip list — `AddUnitAnimationProperties`
 * ("Add/Remove Unit Animation Tag", UI\TriggerStrings.txt). A tag is the same kind of word a
 * unit type's `Animprops` line holds, and the GUI takes any string, so it comes in two kinds:
 *
 *   * a TIER/STATE word (`alternate`, `upgrade first` — TIER_PROPS) joins the unit's own props,
 *     and applyAnimProps does with it exactly what it does with a morphed or upgraded type's;
 *   * any other word (`work`, `gold`, `defend`) is a POSE: a clip that carries it takes the place
 *     of the same clip without it. Test of Balance's pillar tags itself `work` near the end and
 *     its Obelisk.mdx has "stand", "stand work" and "stand alternate" — so its stand becomes the
 *     "stand work" one, which is what a tag on the plain action can only mean.
 *
 * Indices are kept (a replaced clip is blanked, never removed), because everything downstream
 * of buildAnimSet is an index into the MODEL's own sequence list. Returns the list to hand
 * buildAnimSet and the props to add to the type's.
 */
export function scriptAnimTags(seqs: Array<{ name: string }>, tags: readonly string[]): { seqs: Array<{ name: string }>; props: string[] } {
  const words = [...new Set(tags.flatMap((t) => t.toLowerCase().split(/[\s,]+/)).filter(Boolean))];
  const props = words.filter((w) => TIER_PROPS.has(w));
  const poses = words.filter((w) => !TIER_PROPS.has(w));
  if (!poses.length) return { seqs, props };
  const tokens = (n: string) => n.toLowerCase().split(/[\s\-_]+/).filter(Boolean);
  // The action a clip names, as an unordered set without its variant number (applyAnimProps'
  // baseKey), so "Stand Work - 2" replaces "Stand - 2" and "Stand" alike.
  const key = (ts: string[]) => ts.filter((t) => !/^\d+$/.test(t)).sort().join(" ");
  const tagged = new Set<string>();
  const out = seqs.map((s) => {
    const ts = tokens(s.name);
    if (!poses.every((w) => ts.includes(w))) return { name: s.name };
    const rest = ts.filter((t) => !poses.includes(t));
    tagged.add(key(rest));
    return { name: rest.join(" ") };
  });
  return {
    seqs: out.map((s, i) => (tagged.has(key(tokens(s.name))) && out[i].name === seqs[i].name ? { name: "(none)" } : s)),
    props,
  };
}

/**
 * The two clips a PORTRAIT bust plays — its resting "Portrait" and its "Portrait Talk" — for
 * the form the unit is in right now (indices into the bust's own sequence list, -1 for none).
 *
 * Read through applyAnimProps like every other pick, plus one rule it cannot make on its own:
 * in a STATE form (`alternate`/`alternateex`) the clips carrying that state come FIRST, and a
 * leftover untokened clip is only a fallback for a bust that authored no clip of its own. The
 * override test there compares actions as WORDS, and a bust's names carry words that are not
 * actions — the Goblin Alchemist's is the case that showed it:
 *
 *     HEROGoblinALCHEMIST_Portrait.mdx:  "Portrait" · "Portrait - 2" · "Portrait - 3"
 *                                        · "Portrait talk - GOBLIN" · "Portrait Alternate" · …
 *                                        · "Portrait Talk Alternate"
 *
 * "GOBLIN" makes the goblin's talk a different action from "Portrait Talk Alternate", so it
 * survived into Chemical Rage, sat first in the file, and the ogre's bust spoke every voice
 * line with the goblin's mouth before dropping back into its own idle. The plain form needs no
 * rule: a clip carrying a state it is not in is always blanked (`foreignState`).
 */
export function portraitClips(raw: Array<{ name: string }>, animProps: string[] = []): { rest: number; talk: number } {
  const seqs = applyAnimProps(raw, animProps);
  const inState = animProps.some((p) => STATE_PROPS.has(p));
  const pick = (test: (n: string) => boolean): number => {
    const hits = seqs.map((s, i) => ({ s, i })).filter(({ s }) => test(s.name));
    return ((inState && hits.find(({ s }) => s.mine)) || hits[0])?.i ?? -1;
  };
  const rest = pick((n) => /^portrait/i.test(n) && !/talk/i.test(n));
  return {
    rest: rest >= 0 ? rest : pick((n) => /portrait/i.test(n)),
    talk: pick((n) => /portrait\s*talk/i.test(n)),
  };
}

export function animPropsFor(def: { animProps?: string[] } | undefined, rooted: boolean): string[] | undefined {
  if (!rooted) return def?.animProps;
  return [...(def?.animProps ?? []), "alternate"];
}

/**
 * Is this a SWIM clip — one whose name carries the word `swim` ("Attack Swim", "MORPH swim", "stand
 * swim alternate")? Swimming is a STATE (deep water), and while a unit is in it its swim clips are
 * RENAMED to the plain words (`scriptAnimTags` with the "swim" pose, RtsController.swimPoses). So a
 * name that still says "swim" is, by construction, a clip of a state the unit is NOT in, and no
 * picker may take it — the developer's rule, 2026-12-16: "Swim animations only play during that
 * state, for all units".
 */
export const isSwimClip = (name: string): boolean => /(^|[\s\-_])swim($|[\s\-_])/i.test(name);

export function buildAnimSet(raw: Array<{ name: string }>, animProps: string[] = []): AnimSet {
  const seqs = applyAnimProps(raw, animProps);
  // Every lookup below skips a swim clip (`isSwimClip`) — the anchored ones could not match one
  // anyway, but the loose fallbacks (`/^death/`, `/attack/`, `/^stand/`) could, on a model that
  // lists its swim clip first.
  const find = (re: RegExp): number => seqs.findIndex((s) => re.test(s.name) && !isSwimClip(s.name));
  const indices = (re: RegExp): number[] =>
    seqs.map((s, i) => ({ n: s.name, i })).filter(({ n }) => re.test(n) && !isSwimClip(n)).map(({ i }) => i);
  // The "plain" idle-stand / auto-attack clips: the base name or a numbered variant
  // ("Stand", "Stand - 2", "Attack -1"), with NO trailing word. Everything with a WORD
  // after it is a context/state clip and is deliberately excluded: "* Swim" (only while
  // swimming, and then as a pose that renames it — a land unit playing its swim swing/idle is
  // the bug in issue #38), "* Gold"/"* Lumber" (carry pose, chosen by carry
  // state), "Stand Ready"/"Stand Victory"/"Stand Defend"/"Stand Work" and "Attack Defend"
  // /"Attack Alternate"/"Attack Slam" (ability/stance clips, not the idle/attack loop).
  // `standVariants` is the full plain-stand set; the idle draws from it by rarity, drawVariant (we drive
  // that ourselves — our units are raw MdxComplexInstances, NOT mdx-m3-viewer Widgets, so its
  // Widget.update → randomStandSequence never runs). `stand` is the FIRST plain stand, the
  // canonical idle (never a swim/carry clip). Attack swings ARE randomized here (swing-driven,
  // below). Verified against real models — Footman "Stand - 1/2/4", Peasant
  // "Stand/-2/-3/-4", Naga "Stand"+"Stand - 2" alongside its Swim/Ready variants (issue #38).
  const PLAIN_STAND = /^stand(\s*-?\s*\d+)?\s*$/i;
  const PLAIN_ATTACK = /^attack(\s*-?\s*\d+)?\s*$/i;
  /**
   * The idle stands — and, while the unit is wearing the ALTERNATE half of its model, only the
   * stands that belong to that half.
   *
   * `applyAnimProps` blanks a plain clip when the alternate half names the same action, and for
   * four of the five Ancients that is the end of it: AncientOfWar.mdx's "stand alternate"
   * overrides its "Stand - 1"/"Stand- 2" and the planted tree stands correctly. AncientProtector
   * .mdx is the exception the docs flagged and could not settle without looking: its planted
   * stand is authored **"Stand Walk Alternate"**, which no plain-stand pattern matches and whose
   * base tokens ("stand walk") match none of the four mobile "Stand"/"Stand 2-4" clips — so
   * those survived, won this lookup, and a ROOTED tower stood in its walking pose. It reads
   * exactly like a misplaced model: the walker's pose sits forward of the root patch it is
   * planted in.
   *
   * A state half is a COMPLETE set of poses for a form the unit is genuinely in, so anything
   * left over from the other half is never a legitimate stand for it — hence the fallback to
   * "any clip of MINE whose name starts with stand" before the plain ones. Tiers are
   * deliberately excluded (STATE_PROPS): a tier routinely shares clips with the base model.
   */
  const alternateForm = animProps.some((p) => STATE_PROPS.has(p));
  const plainStands = indices(PLAIN_STAND);
  const ownStands = alternateForm && !plainStands.some((i) => seqs[i].mine)
    ? indices(/^stand/i).filter((i) => seqs[i].mine)
    : [];
  const standVariants = ownStands.length ? ownStands : plainStands;
  /**
   * The SWING clips, for a model that authors no plain "Attack" at all.
   *
   * 102 of the 835 unit models are in that position, and picking "the first sequence
   * whose name contains attack" is wrong for the biggest group of them: the Owlbear
   * (nowb/nowe/nowk — the Wildkin, the Enraged and the Berserk), the sasquatches and the
   * furbolgs all author
   *
   *     "Attack Spell Slam" | "Attack Slam" | "Attack Slam -2"
   *
   * in that order, so the melee swing resolved to the WAR STOMP — a two-armed ground pound the
   * unit played at every blow, while its two real slams never ran. Rise of the Naga puts a
   * Berserk Wildkin in a cinematic swinging at a Watcher, which is where it shows.
   *
   * A `spell` clip is a CAST, and casts are chosen by the cast-tag matcher off `seqNames`, not
   * here. The other exclusions are the ones the carry-attack list already makes for the same
   * reason: a stance ("defend"), a state we never enter ("swim"), a carry pose ("gold"/
   * "lumber"), or another form's clip ("alternate" — already renamed or blanked by
   * applyAnimProps when the props are on, so this only catches the case where they are off).
   */
  const MELEE_ATTACK = /attack/i;
  const NOT_A_SWING = /spell|defend|swim|gold|lumber|alternate/i;
  const allSwings = indices(PLAIN_ATTACK).length
    ? indices(PLAIN_ATTACK)
    : indices(MELEE_ATTACK).filter((i) => !NOT_A_SWING.test(seqs[i].name));
  /**
   * …and while the unit wears the ALTERNATE half of its model, only that half's swings —
   * the same sentence `ownStands` is written from, for the same reason: an alternate half is
   * a COMPLETE set of poses for a form the unit is genuinely in, so anything left over from
   * the other half is never a legitimate swing for it.
   *
   * HeroGoblinAlchemist.mdx is what needs it said out loud. Its two halves name the same
   * action three and two times over —
   *
   *     "attack one alternate" | "Attack One alternate - 2" | "Attack One Alternate - 3"
   *     "attack one -1 NEW"    | "attack one - 2 NEW"
   *
   * — but that stray "NEW" is a BASE token the alternate names have not got, so
   * applyAnimProps' override test (an unordered set of base tokens, deliberately blind to the
   * numbering) could not see the pair as one action and left the walking form's two standing.
   * They then won a place in the swing pool alongside the alternate's three, and a raging
   * Alchemist threw punches with his goblin-form arms every other blow.
   */
  const attackVariants = alternateForm && allSwings.some((i) => seqs[i].mine)
    ? allSwings.filter((i) => seqs[i].mine)
    : allSwings;
  const stand = standVariants.length
    ? standVariants[0]
    : find(/^stand(\s|$|-)/i) >= 0
      ? find(/^stand(\s|$|-)/i)
      : find(/^stand/i);
  // The plain "Walk" must not match "Walk Fast" (a distinct gait, chosen by speed) — hence
  // the anchored test first, with the loose one only as a last-resort fallback.
  const walk = find(/^walk(\s*-?\s*\d+)?\s*$/i) >= 0 ? find(/^walk(\s*-?\s*\d+)?\s*$/i) : find(/^walk(?! fast)/i);
  const walkFast = find(/^walk fast/i);
  // …and if a model authors nothing but cast clips, that IS its attack: a Priest's only
  // "attack" is its "Spell Attack" (12 models, all of them casters), so the loose match stays
  // as the last resort rather than leaving them with no swing at all.
  const attack = attackVariants.length ? attackVariants[0] : find(/attack/i);
  // Carry-attack swings, chosen by the worker's carried resource (issue #35). "* Swim"
  // is excluded here too so a laden worker never swings a swim clip.
  const carryAttack = seqs
    .map((s, i) => ({ n: s.name, i }))
    .filter(({ n }) => /attack/i.test(n) && !/defend|alternate|slam|swim/i.test(n));
  const attackGold = carryAttack.filter(({ n }) => /gold/i.test(n)).map(({ i }) => i);
  const attackLumber = carryAttack.filter(({ n }) => /lumber/i.test(n)).map(({ i }) => i);
  const or = (a: number, b: number) => (a >= 0 ? a : b);
  /**
   * The work pose, matched by TOKENS rather than by the phrase "stand work".
   *
   * That distinction is the whole of it, and TreeOfLife.mdx is why: its production clip is
   * authored
   *
   *     "stand birth alternate work upgrade first second"
   *
   * — the words in an order nobody would guess, which a substring test for "stand work"
   * cannot see. So a Tree of Life training a Wisp or teching up found no work clip, the
   * picker returned -1, and the tree simply held whatever it had been playing. (The Ancients
   * spell theirs "stand work alternate" and were fine; this is the same trap
   * `applyAnimProps` already handles by comparing token SETS, for the same reason.)
   *
   * Excluded the same way the swings are: a carry variant is a worker's laden pose, and an
   * "alternate" that survived applyAnimProps belongs to the form the unit is NOT in — an
   * uprooted Ancient's queue is halted, not cancelled, so the picker still asks for a work
   * clip while it walks and must be told there is none.
   */
  const workTokens = (n: string): string[] => n.toLowerCase().split(/[\s\-_]+/).filter(Boolean);
  const standWork = seqs.findIndex((s) => {
    const t = workTokens(s.name);
    return t.includes("stand") && t.includes("work") && !t.includes("gold") && !t.includes("lumber") && !t.includes("alternate");
  });
  // Anchored on the whole phrase: "Stand Work Gold" is deliberately excluded from
  // `standWork` above (it is a mining pose, not a production one) and is found here instead.
  // See the field's own note for why only the Acolyte has one.
  const standWorkGold = find(/^stand work gold\s*$/i);
  const CREW_ORDINALS = ["first", "second", "third", "fourth", "fifth"];
  const standWorkCrew: number[] = [];
  seqs.forEach((s, i) => {
    const t = workTokens(s.name);
    if (t.length !== 3 || t[0] !== "stand" || t[1] !== "work") return;
    const n = CREW_ORDINALS.indexOf(t[2]) + 1;
    if (n <= 0) return;
    while (standWorkCrew.length <= n) standWorkCrew.push(-1);
    if (standWorkCrew[n] < 0) standWorkCrew[n] = i;
  });
  return {
    stand,
    standVariants: standVariants.length ? standVariants : stand >= 0 ? [stand] : [],
    walk,
    walkFast,
    attack,
    attackVariants: attackVariants.length ? attackVariants : attack >= 0 ? [attack] : [],
    attackGold,
    attackLumber,
    // Anchored, so this is the model's OWN slam and never some other tier's: the Mountain
    // King authors "Attack Slam" and "Attack Slam Alternate" (Avatar), and applyAnimProps
    // has already renamed the alternate to a bare "Attack Slam" — or blanked it — by here.
    attackSlam: find(/^attack slam\s*$/i),
    // Anchored like the slam, and spelled either way round the models spell it (Chimaera.mdx's
    // "attack spell", the casters' "Spell Attack"). The anchor keeps out the Owlbear's
    // "Attack Spell Slam", which is its War Stomp, and the bear's "Attack Spell Alternate" —
    // already a bare "Attack Spell" here when the bear is the form being worn.
    attackSpell: find(/^(attack spell|spell attack)(\s*-?\s*\d+)?\s*$/i),
    // Anchored for the same reason as the slam: "Stand Ready Alternate" is the OTHER form's
    // stance and has already been renamed to a bare "Stand Ready" by applyAnimProps when
    // the alternate props are on. And in the alternate form only a clip of MINE counts — a
    // state half is a complete set of poses (see ownStands), so a bear form with no ready
    // clip has none, rather than borrowing the night elf's.
    standReady: (() => {
      const i = find(/^stand ready\s*$/i);
      return i >= 0 && alternateForm && !seqs[i].mine ? -1 : i;
    })(),
    ...(() => {
      const ready = find(/^stand ready\s*$/i);
      const own = ready >= 0 && alternateForm && !seqs[ready].mine ? -1 : ready;
      return { standReadyGold: or(find(/^stand ready gold\s*$/i), own), standReadyLumber: or(find(/^stand ready lumber\s*$/i), own) };
    })(),
    // The Sapper's file lists "death spell" FIRST, so the plain search had him explode however he died.
    death: or(find(/^death(?!\s*spell)/i), find(/^death/i)),
    deathSpell: find(/^death\s*spell/i),
    standGold: or(find(/stand gold/i), stand),
    walkGold: or(find(/walk gold/i), walk),
    standLumber: or(find(/stand lumber/i), stand),
    walkLumber: or(find(/walk lumber/i), walk),
    chopLumber: or(find(/attack lumber/i), attack),
    standWork,
    standWorkGold,
    standWorkCrew,
    // A worker with no work clip hammers with its attack swing — which is exactly what a
    // Peasant does, and why this fallback cannot be shared with `standWork` above.
    //
    // …but "no work clip" has to include the ACOLYTE's, and that is the middle rung. Its
    // model authors no "Stand Work" at all — its one working pose is "Stand Work Gold", and
    // WC3 plays that same kneel for all three of the jobs it has: mining a Haunted Gold Mine,
    // repairing, and the summoning gesture it makes over a building it lays down. Falling
    // straight through to `attack` had an Acolyte swing at everything it mended.
    build: or(standWork, or(standWorkGold, attack)),
    decayFlesh: find(/decay flesh/i),
    decayBone: find(/decay bone/i),
    dissipate: find(/^dissipate/i),
    // Anchored: "Morph" must not pick up "Morph Alternate", which is the OTHER direction's
    // clip and is already renamed to a plain "Morph" whenever the alternate props are on.
    morph: find(/^morph(\s*-?\s*\d+)?\s*$/i),
    seqNames: seqs.map((s) => s.name),
    // Only for a two-form STATE: a tier's untokened clips are shared by design (see
    // applyAnimProps), so there is no other body for a cast to wander into.
    seqMine: seqs.map((s) => !!s.mine && animProps.some((p) => STATE_PROPS.has(p.toLowerCase()))),
  };
}

/** Is `seq` one of the model's SWING clips — any pool the attacking branch may have picked
 *  from, not just the pool it would pick from NOW. The pool is re-derived every tick from the
 *  carry state and `swingSlam`, so asking "is the current clip in the current pool" judged a
 *  slam as "not a swing" the tick after the proc cleared, and dropped it for the ready stance
 *  mid-blow. A tower's stand-attack clip is excluded on purpose: that one loops as its stand. */
export function isSwingClip(a: AnimSet, seq: number): boolean {
  if (seq < 0) return false;
  return (
    (seq === a.attackSlam || seq === a.attackSpell || a.attackVariants.includes(seq) || a.attackGold.includes(seq) || a.attackLumber.includes(seq)) &&
    !a.standVariants.includes(seq)
  );
}

/**
 * Which of a clip's numbered variants plays next: a draw weighted 1 / 2^rarity, made afresh each
 * time one ends, so the same clip may come up twice running. An MDX sequence's `Rarity` is how
 * SELDOM it plays: 0 is the clip a unit is in nearly all the time, and 257 of the install's 298
 * unit models with several plain stands mark the others 2 to 5. HeroArchMage.mdx's three are 0, 3
 * and 5, so he sits still 86 % of the time and hangs his staff over the saddle (Stand 3) about
 * once in forty clips. Drawn evenly, he shifted it from hand to hand without a pause.
 *
 * No file says how a rarity becomes a chance; here each step of it halves the clip's weight.
 *
 * `roll` is 0..1. -1 for an empty list.
 */
export function drawVariant(variants: readonly number[], seqs: ReadonlyArray<{ rarity?: number }> | undefined, roll: number): number {
  if (variants.length < 2) return variants[0] ?? -1;
  const weight = (i: number): number => 2 ** -(seqs?.[i]?.rarity ?? 0);
  let left = 0;
  for (const i of variants) left += weight(i);
  left *= roll;
  for (const i of variants) {
    left -= weight(i);
    if (left < 0) return i;
  }
  return variants[variants.length - 1];
}

/** The "Birth" construction sequence + its frame interval, if the model has one. */
export function findBirthFields(
  seqs: Array<{ name: string; interval?: ArrayLike<number> }>,
  animProps: string[] = [],
): {
  birthSeq: number;
  birthStart: number;
  birthEnd: number;
} {
  // A tiered building has its OWN birth clip ("Birth Upgrade First" is the Keep rising out of
  // the Town Hall), so the construction animation has to be picked per tier too.
  const named = applyAnimProps(seqs, animProps);
  const birthSeq = named.findIndex((s) => /^birth$/i.test(s.name));
  const iv = birthSeq >= 0 ? seqs[birthSeq].interval : undefined;
  return { birthSeq, birthStart: iv ? iv[0] : 0, birthEnd: iv ? iv[1] : 0 };
}

/** Choose the animation sequence for a unit's current state, using the
 *  worker's carried resource so peasants walk/stand/chop with the right
 *  gold- and lumber-carrying clips. */
/** Apply an animation playback rate to a unit's model. WC3 re-rates the attack and walk
 *  clips from the unit's live attack/move speed; everything else (stand, cast, death,
 *  birth) plays at its authored rate. JASS SetUnitTimeScale is an INDEPENDENT override
 *  multiplied on top (TriggerStrings "Change Unit Animation Speed"), not a replacement. */
export function setAnimRate(e: AnimEntry, rate: number): void {
  const r = rate * e.timeScale;
  if (Math.abs(r - e.curRate) < 1e-3) return;
  e.curRate = r;
  e.unit.instance.timeScale = r;
}


/** The attack clip's playback rate: the unit's attack-speed factor, and nothing else. An
 *  unhasted unit swings at the rate its clip was authored at; a Bloodlusted Grunt swings
 *  40% faster and its strike lands 40% sooner, staying in phase with the damage-point-
 *  timed hit. Since attack speed divides `damagePoint`/`backswing` from their baselines
 *  by exactly that factor, the live/base ratio recovers it without the sim having to
 *  publish it.
 *
 *  It is NOT `clip length / (damagePoint + backswing)`. That pair looks like the clip's
 *  authored length on the units one checks first (Footman 0.5+0.5 = his 1000ms
 *  "Attack - 1"; Archmage 0.55+0.85 = 1400ms), but across every model only 377 of
 *  706 plain-attack clips land within 10% of it — 265 are LONGER, so fitting them to the
 *  pair played them up to 2.5x too fast while their cooldown stayed right (Frost/Fire
 *  Treant 1.5s clips against a 0.6 pair). The giveaway is a unit whose own variants
 *  disagree: the Peasant's "Attack" is 1000ms and his "Attack -2" 1270ms under ONE
 *  dmgpt1/backSw1 pair, so no rate fitted to that pair can be right for both — the
 *  engine simply plays each at its authored length. */
export function attackAnimRate(u: RenderUnit): number {
  const w = u.swingWeapon ?? u.weapon;
  if (!w) return 1;
  const swing = w.damagePoint + w.backswing;
  const base = w.baseDamagePoint + w.baseBackswing;
  if (swing <= 0 || base <= 0) return 1; // no authored timing (a summon with no weapons row)
  return base / swing;
}


/** The walk clip and its playback rate for a unit's CURRENT move speed. `walk`/`run`
 *  (unitUI) are the speeds the model's "Walk"/"Walk Fast" clips were authored for, so the
 *  rate is simply speed/gait — which is what keeps a slowed unit's feet from skating and
 *  makes an Endurance Aura visibly quicken the stride. A model with a distinct "Walk Fast"
 *  switches to it once past the midpoint of the two gaits (Kodo Beast walk=100/run=240 →
 *  midpoint 170; at spd 220 it runs, rated 220/240 = 0.92). Scaling by `modelScale` is
 *  Warsmash's reading and physically sound — a model drawn 1.75x larger takes a 1.75x
 *  longer stride per cycle, so it must play slower to cover the same ground (the four
 *  Quillbeast tiers share one model and one 90/300 gait, differing only in modelScale) —
 *  but it is the one part of this I could not verify against the real client. */
export function walkAnim(e: AnimEntry, u: RenderUnit, seq: number): { seq: number; rate: number } {
  const { animWalkSpeed: walk, animRunSpeed: run } = e;
  if (walk <= 0) return { seq, rate: 1 }; // no gait data — leave the clip at its authored rate
  let gait = walk;
  let clip = seq;
  // Only the plain walk has a Fast variant; a laden worker's "Walk Gold"/"Walk Lumber"
  // keeps its own clip and is simply re-rated against the base gait.
  if (seq === e.anims.walk && run > walk && e.anims.walkFast >= 0 && u.speed >= (walk + run) / 2) {
    gait = run;
    clip = e.anims.walkFast;
  }
  return { seq: clip, rate: u.speed / (gait * (e.baseScale || 1)) };
}


export function pickSequence(a: AnimSet, u: RenderUnit, moving: boolean): number {
  const carry = u.worker
    ? u.worker.carryGold > 0
      ? "gold"
      : u.worker.carryLumber > 0
        ? "lumber"
        : null
    : null;
  // Movement wins over everything: a worker ordered to move mid-harvest walks
  // (with the right carry clip) instead of staying stuck in the chop pose.
  // `moving` is the *effective* move flag — a unit inching along in a crowd
  // reads as standing so it doesn't run in place (see the tick loop).
  //
  // …and a model with NO walk clip travels in its stand. The Wisp is the one that matters:
  // it authors five clips and not one of them is a Walk, because it hovers — the idle IS its
  // travel pose, and WC3 shows exactly that. Falling through to `a.walk` = -1 meant the caller
  // had no sequence to apply and simply left whatever was playing on the model, so a wisp
  // recalled off a tree flew the whole way there still wearing "Stand Lumber".
  if (moving) {
    const clip = carry === "gold" ? a.walkGold : carry === "lumber" ? a.walkLumber : a.walk;
    return clip >= 0 ? clip : a.stand;
  }
  if (u.constructing || u.repair?.active) return a.build; // hammering (build/repair)
  // A building actively producing (a unit in its queue) runs its "Stand Work"
  // clip — the blacksmith hammers, the barracks stirs, the Ancient of Lore's
  // "Stand Work Alternate" (it trains only while planted, so the pose lives on the
  // alternate half of its model). -1 → no-op for the structures that lack one, which
  // is most of them, and for an UPROOTED Ancient: its queue is halted rather than
  // cancelled, and a walking tree must not play the planted one's working pose.
  if (u.building && u.building.queue.length > 0) return a.standWork;
  // A building that shows its CREW: the Entangled Gold Mine wears "Stand Work First" for one
  // wisp inside up to "Stand Work Fifth" for five, and its plain stand when empty (see
  // AnimSet.standWorkCrew). A count past the last ordinal the model authors holds the last.
  if (u.building && u.garrison.length > 0 && a.standWorkCrew.length > 1) {
    const clip = a.standWorkCrew[Math.min(u.garrison.length, a.standWorkCrew.length - 1)];
    if (clip >= 0) return clip;
  }
  // Only the ACTIVE chop plays the harvest swing — a worker merely holding
  // lumber while standing (its tree fell and it's about to return, so `working`
  // isn't cleared yet) shows the Stand Lumber pose, not the chop.
  //
  // …and a gatherer with no SWING to play holds the LUMBER pose. Wisp.mdx authors exactly five
  // clips — stand / Birth / Death / Stand Lumber / Stand Work — and no attack of any kind,
  // because a wisp does not hit the tree: it bonds to it and the lumber arrives. "Stand Lumber"
  // is the pose authored for exactly that, and the two are not interchangeable: "Stand Work" is
  // the hammering it does to build and to Renew (a repair — see the `u.repair` line above), and
  // wearing that one in the canopy is what made the harvest read as an animation of our own
  // rather than the one the model ships.
  // An Acolyte kneeling in a Haunted Gold Mine's ring works the mine WHERE IT STANDS, and
  // Acolyte.mdx authors the pose for exactly that ("Stand Work Gold"). Asked before the chop
  // below because the two are different jobs: the chop is a swing at a tree, this is a
  // channel at a mine, and the Acolyte has no swing to lend.
  if (u.working && u.order === "harvest" && u.ringSlot > 0 && a.standWorkGold >= 0) return a.standWorkGold;
  if (u.working && u.order === "harvest") return a.chopLumber >= 0 ? a.chopLumber : a.standLumber;
  // NOTE: no `inCombat → attack` here. The attack clip is owned entirely by the
  // swing-driven block above (triggered per swing). Reaching pickSequence while in
  // combat means the swing was broken by walking (backswing move-canceled), so the
  // unit stands out the recovery until its next real swing — it does not attack.
  return carry === "gold" ? a.standGold : carry === "lumber" ? a.standLumber : a.stand;
}


/**
 * WHERE IN A CLIP a model's SND event lands, and how often it comes round.
 *
 * `times` are the model-global milliseconds the event fires at (SoundBoard.repairBlowTimes
 * reads them straight off the MDX's event object), and a sequence is an interval on that very
 * same timeline — so the track belonging to THIS clip is simply the one inside it, and its
 * phase is the distance from the clip's start. Peasant.mdx parks one `SNDXAREP` track in each
 * of its three "Stand Work" clips (191567 inside [191333, 191933]), so the hammer lands 234 ms
 * into a 600 ms swing rather than at the top of the loop; Peon.mdx does the same at 300 of 567.
 *
 * Seconds out, milliseconds in. Null when the clip holds no such event — which is a real
 * answer and not a gap (an Acolyte's work pose carries none), so the caller stays silent.
 */
export function eventCycle(inst: SeqSource, idx: number, times: number[]): { period: number; phase: number } | null {
  if (idx < 0 || !times.length) return null;
  const iv = inst.model.sequences[idx]?.interval;
  if (!iv || iv.length < 2) return null;
  const [start, end] = [iv[0], iv[1]];
  const period = (end - start) / 1000;
  if (period <= 0) return null;
  // The FIRST track inside the interval: a work clip holds exactly one blow, and a model that
  // wrote two would still be led by the earlier of them.
  for (const t of times) {
    if (t >= start && t <= end) return { period, phase: (t - start) / 1000 };
  }
  return null;
}

export function seqDuration(inst: SeqSource, idx: number, fallback: number): number {
  if (idx < 0) return fallback;
  const iv = inst.model.sequences[idx]?.interval;
  if (!iv || iv.length < 2) return fallback;
  const dur = (iv[1] - iv[0]) / 1000;
  return dur > 0 ? dur : fallback;
}

