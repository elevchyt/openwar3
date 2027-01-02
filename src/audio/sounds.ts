import { MappedData } from "mdx-m3-viewer/dist/cjs/utils/mappeddata";
import MdlxModel from "mdx-m3-viewer/dist/cjs/parsers/mdlx/model";
import { parseWar3Skins, skinValue, WAR3SKINS } from "../data/war3skins";
import { skinVersionSuffix } from "../data/edition";
import { LayeredDataSource } from "../vfs/layered";
import { onEditionChange } from "../data/edition";
import { playedGame } from "../mods/games";
import type { DataSource } from "../vfs/types";
import { decodeGameText } from "../vfs/gameText";
import { ResponsePacing, type PaceBody } from "./responsePacing";
import { soundLength } from "./soundLength";

// Unit voice lines & sound effects, sourced entirely from the real WC3 sound data
// (the safest source of truth). Mappings, verified against the real game data:
//
//   Units\UnitUI.slk  `unitSound`  → sound-set LABEL (hfoo → "Footman")
//                     `weap1`      → weapon-impact base ("MetalMediumSlice")
//                     `weap2`      → lumber/2nd weapon base ("AxeMediumChop")
//                     `armor`      → material struck ("Metal"/"Flesh"/"Wood"/…)
//   UI\SoundInfo\UnitAckSounds.slk    row `<label><Category>`   (voice acks)
//   UI\SoundInfo\AnimSounds.slk       row `<label>Death`        (death cries)
//   UI\SoundInfo\UnitCombatSounds.slk row `<weap><armor>`       (impacts + chops)
//   UI\SoundInfo\UISounds.slk         row `<name>`              (interface sounds)
//
// A unit's/missile's ATTACK sound is NOT in any of the above nor in the model's own
// folder — it's embedded in the MODEL as an `SND` event object (e.g. Rifleman.mdx
// carries "SNDXKRIF"). The 4-char code (KRIF) resolves via UI\SoundInfo\AnimLookups.slk
// (code → SoundLabel) then UI\SoundInfo\AnimSounds.slk (label → WAVs + 3D metadata).
// The leading letter categorises it: K = the unit's own fire sound (gunshot, mortar
// boom, dragon breath, tower fire), M = a missile's launch/impact whoosh, D = death.
// This is why the Rifleman's gunshot (Units\Human\Rifleman\RiflemanAttack1.wav) and
// the Frost Wyrm's missile sound (in the FireBallMissile folder!) can't be found by
// scanning the model's own folder — resolveModelSounds() walks this chain instead.
//
// Row keys are matched CASE-INSENSITIVELY: WC3's data is inconsistent (e.g. unit
// `halt` has unitSound "AltarofKings" but the ack row is "AltarOfKingsWhat"), and
// the engine looks them up case-insensitively — an exact match silently dropped
// the Altars, Tree of Life, Boneyard, Slaughterhouse voices.
//
// Channels:
//   VOICE  (What/Yes/YesAttack/Pissed/Warcry/Ready) — one exclusive channel PER
//          SOURCE (a unit/building instance), so different units/buildings overlap
//          freely, but while a given source's line plays its own further requests
//          are DROPPED (never cut) until it finishes. Source-less voices (e.g. a
//          just-trained unit's "Ready") each get a fresh key so they always overlap.
//          A global MAX_VOICES cap bounds a pathological burst.
//   Death / Impact / UI — overlapping one-shot pools (deaths & impacts capped).
//   Loops  — named looping sounds (building construction).
//
// Across ALL of them one rule holds: the same WAV is never in the air twice at once on a
// client (issue #84) — identical copies phase into a doubled smear rather than sounding
// louder. A clip's other variants are taken first, and when they're all up the copy that
// keeps the file is the one the player can actually HEAR: audibility is (re)measured from
// the current camera, so a clang out past its DistanceCutoff counts as not playing and
// yields to the same clang landing next to the listener. See pickVariant().

export type SoundCategory = "What" | "Yes" | "YesAttack" | "Pissed" | "Warcry" | "Ready" | "Death";

/** A world position for a positional (WANT3D) sound. z is optional (defaults to 0 —
 *  panning is driven by the XY azimuth to the listener, so height barely matters). */
export interface SoundPos {
  x: number;
  y: number;
  z?: number;
}

const ACK_TABLE = "UI\\SoundInfo\\UnitAckSounds.slk";
const ANIM_TABLE = "UI\\SoundInfo\\AnimSounds.slk";
/** How a WAV with no SLK row of its own plays as a spell sound (an effect folder's cast sound,
 *  a Polymorph poof): a WANT3D world sound, panned and attenuated from where it happens. */
const EFFECT_WAV_META = { gain: 0.8, pitch: 1, pitchVar: 0.03, threeD: true, refDist: 800, maxDist: 10000, cutoff: 3500 };
const COMBAT_TABLE = "UI\\SoundInfo\\UnitCombatSounds.slk";
const UI_TABLE = "UI\\SoundInfo\\UISounds.slk";
const AMBIENCE_TABLE = "UI\\SoundInfo\\AmbienceSounds.slk"; // dawn/dusk cries, weather beds
const ANIMLOOKUPS_TABLE = "UI\\SoundInfo\\AnimLookups.slk"; // SND event code → SoundLabel
const ABILITY_TABLE = "UI\\SoundInfo\\AbilitySounds.slk"; // spell sounds, by label
const DIALOG_TABLE = "UI\\SoundInfo\\DialogSounds.slk"; // campaign dialogue lines
// (SoundLabel → WAVs + 3D metadata is AnimSounds.slk — already loaded under the "anim" tag.)

// A sound LABEL lives in ONE namespace spanning every SoundInfo table — a script's
// SetSoundParamsFromLabel(snd, "N03Tyrande01") means DialogSounds, and
// SetSoundParamsFromLabel(snd, "HeroDeathKnightPissed") means UnitAckSounds, with no
// hint at the call site which table to look in. So labelParams() searches them all.
// (EnvironmentSounds.slk is NOT in the list: despite the name it's the EAX reverb
// config — keyed by EnvironmentType, not by a sound label. MIDISounds.slk is the MIDI
// ambience beds, which we don't synthesize.)
const LABEL_TABLES = ["ui", "ack", "anim", "combat", "ability", "ambience", "dialog"] as const;

/** The SND event code a worker's model fires on every blow of its "Stand Work" clip —
 *  AnimLookups `AREP` → AnimSounds `Repair`. Building and repairing are one gesture in WC3
 *  (`Ahrp`/`Arep`/`Arst`/`Aren` are the same button), and this is its sound. */
const REPAIR_EVENT = "AREP";

/** The playback parameters a SoundInfo row carries — what `SetSoundParamsFromLabel`
 *  copies onto a `sound` handle, and what `CreateSoundFromLabel` builds one from.
 *  `volume` is the raw SLK 0–127 scale, because that is JASS's scale too
 *  (`SetSoundVolumeBJ` = `PercentToInt(percent, 127)`). */
export interface SoundLabelParams {
  files: string[]; // full MPQ paths of the row's variants (FileNames × DirectoryBase)
  volume: number; // 0–127
  pitch: number;
  pitchVar: number;
  channel: number;
  threeD: boolean; // Flags contains WANT3D
  minDist: number;
  maxDist: number;
  cutoff: number;
}

/** A `sound` handle's playback spec, as the JASS natives configure it (see
 *  src/jass/natives/sound.ts). Purely a value object — the SoundBoard never sees a
 *  JASS handle, only an opaque `id` to key the playing voice by. */
export interface ScriptSoundSpec {
  /** Seconds, as the script declared it (SetSoundDuration), or 0: for a board nobody hears. */
  duration?: number;
  file: string; // MPQ path of the WAV/MP3
  volume: number; // 0–127 (WC3 scale)
  pitch: number;
  looping: boolean;
  is3D: boolean;
  at: SoundPos | null; // SetSoundPosition / the attached unit's position
  minDist: number;
  maxDist: number;
  cutoff: number;
  coneInside: number; // degrees (0 = omnidirectional)
  coneOutside: number;
  coneOutsideVolume: number; // 0–127
  coneOrient: SoundPos | null; // the cone's facing vector
}

/** The eight `volumegroup`s of common.j (SOUND_VOLUMEGROUP_*), which
 *  `VolumeGroupSetVolume` scales. Our pools map onto them as follows; the mapping is
 *  read off blizzard.j's own `SetCineModeVolumeGroupsImmediateBJ`, which ducks
 *  UNITSOUNDS and UI to **0.00** while leaving MUSIC at 0.55 and AMBIENTSOUNDS at 1.00
 *  during a cinematic — i.e. exactly so the cinematic's own *dialogue* stays audible.
 *  That tells us a script-created `sound` belongs to NONE of these groups, so ours
 *  doesn't route through one either. UNITMOVEMENT (footsteps) and FIRE (doodad fire
 *  loops) have no pool here yet — their gains are recorded and simply have nothing to
 *  scale. */
// common.j's SOUND_VOLUMEGROUP_* indices (VolumeGroupSetVolume). Exported so the Options
// screen can scale the SFX groups off the sound sliders without re-typing the magic numbers.
export const SOUND_GROUP = {
  UNITMOVEMENT: 0,
  UNITSOUNDS: 1,
  COMBAT: 2,
  SPELLS: 3,
  UI: 4,
  MUSIC: 5,
  AMBIENT: 6,
  FIRE: 7,
} as const;
const VG_UNITSOUNDS = SOUND_GROUP.UNITSOUNDS;
const VG_COMBAT = SOUND_GROUP.COMBAT;
const VG_SPELLS = SOUND_GROUP.SPELLS;
const VG_UI = SOUND_GROUP.UI;
const VG_MUSIC = SOUND_GROUP.MUSIC;
const VG_AMBIENT = SOUND_GROUP.AMBIENT;
const VOLUME_GROUPS = 8;

/** Which volume group each one-shot pool answers to by default. A death cry is a unit
 *  sound; a weapon clang is combat. (`playAmbience` shares the uncapped "ui" pool but
 *  is an AMBIENTSOUNDS sound, so it overrides the group at the call site.) */
const POOL_GROUP: Record<"death" | "impact" | "ui" | "spell", number> = {
  death: VG_UNITSOUNDS,
  impact: VG_COMBAT,
  spell: VG_SPELLS,
  ui: VG_UI,
};

const VOICE_CATEGORIES: ReadonlySet<SoundCategory> = new Set<SoundCategory>(["What", "Yes", "YesAttack", "Pissed", "Warcry", "Ready"]);

const MAX_VOICES = 8; // concurrent voice lines across all sources (safety cap on overlap)

/** Concurrent voices allowed per SOUND CHANNEL — the grouping the game's own SoundInfo
 *  SLKs carry in their `Channel` column, read straight off the real archives:
 *    UnitCombatSounds → 5      every weapon-impact clang (all 60 rows)
 *    AnimSounds       → 11     a model's SND attack/fire/death events (591 of 592 rows)
 *    UnitAckSounds    → 1–4    voice lines        AbilitySounds → 13/14    UISounds → 8/12
 *  These are DIFFERENT channels to the engine and each holds its own voices. We used to
 *  run every weapon sound through ONE 5-slot "impact" pool, so a unit's own fire sound
 *  (channel 11) and the clang it lands (channel 5) competed with each other and with
 *  every other unit in the fight. Measured in a 4-Mountain-King creep fight: 112 sounds
 *  requested, 35 dropped — the Mountain King's hammer swing and its MetalHeavyBashFlesh
 *  clang among them, i.e. blows that dealt damage in silence. Budget per channel instead.
 *  The engine's own per-channel voice count isn't in any data file, so this size is ours:
 *  generous enough that a normal fight never drops, small enough to bound a mass battle. */
const CHANNEL_VOICES = 16;
/** How long a field's looping bed takes to die away when its field ends, in seconds. OURS: no file
 *  states one; long enough not to click, short enough not to outlast the fire. */
const LOOP_FADE_S = 0.4;
/** How far a sustained bed carries when no AbilitySounds row names its file: what the loops of that
 *  table all say (`DrainLoop`, `SiphonManaLoop`, `CycloneLoop`…: MinDistance 600, MaxDistance
 *  100000, DistanceCutoff 2000). */
const LOOP_MIN_DISTANCE = 600;
const LOOP_MAX_DISTANCE = 100000;
const LOOP_CUTOFF = 2000;

/** The decoded-PCM cache (`SoundBoard.buffers`) may never hold more than this many bytes.
 *  This budget is OURS — no file in the install describes one — and is sized so the cache
 *  holds the music overlaps a real session actually touches: the menu theme is still fading
 *  as the match's own track decodes (~40-60 MB decoded each), so two long tracks can sit in
 *  the cache beside the whole voice/SFX set. It binds the memory the cache may hold while
 *  staying quiet in play — see trimBuffers(), which sheds LRU and never flings a just-
 *  decoded buffer straight back out. An eviction drops the NEXT request's decode cost (a few
 *  ms off a warm VFS cache), not a live sound: a playing AudioBufferSourceNode holds its own
 *  reference, so playback is untouched. Decoded PCM is float32 drawn from the decoder, so a
 *  buffer's footprint is `length × channels × 4`. */
const AUDIO_BUFFER_BUDGET = 192 * 1024 * 1024;

/** A reserved slot on a channel. `src` is null until the clip's buffer finishes decoding
 *  (the reservation is taken synchronously, playback starts later); `dead` marks a voice
 *  preempted before it ever started, so the decode callback knows not to play it. */
interface PoolVoice {
  src: AudioBufferSourceNode | null;
  dead: boolean;
}

interface Clip {
  paths: string[]; // full MPQ paths of the randomized variants
  gain: number; // 0..1 (Volume / 127)
  pitch: number; // base playback rate
  pitchVar: number; // ± random jitter applied per play (0 = none)
  // Row provenance — present only on clips resolved from a SoundInfo SLK row (resolve()),
  // absent on the ones we synthesize for folder WAVs. `labelParams` hands both back to a
  // script, which reads volume on WC3's own 0–127 scale rather than our 0–1 gain.
  volume127?: number;
  channel?: number;
  // Positional-audio fields, straight from the SoundInfo SLK row (see resolve()).
  threeD: boolean; // Flags contains WANT3D → play through a positional PannerNode
  refDist: number; // MinDistance — full volume within this radius (world units)
  maxDist: number; // MaxDistance — attenuated to silence at this radius
  cutoff: number; // DistanceCutoff — WC3 doesn't play the sound at all beyond this
  // Flags contains CHANNELFULLPREEMPT (or CHANNELFULLPREEMPTOLDEST): when the sound's
  // channel is full the engine TAKES a slot from a voice already playing rather than
  // refusing the new one. 490 of AnimSounds' 592 rows carry it — a unit's attack sound is
  // meant to be heard even mid-brawl. The OLDEST variant names the victim outright, and
  // oldest-first is the only deterministic policy for the plain flag too, so both stop the
  // channel's longest-running voice. UnitCombatSounds carries NEITHER flag on any of its 60
  // rows, so a full combat channel really does refuse the clang — that part is authentic.
  preempt?: boolean;
  // Flags contains NODUPLICATES: this row refuses a second copy of itself outright. Only
  // 69 of UISounds' 133 rows carry it, and GlueScreenClick spells out why in its own
  // comment column — "prevent douple playing of this sound by cancel buttons", i.e. ONE
  // event firing twice, not two presses. A UI row WITHOUT it (InterfaceClick,
  // PlaceBuildingDefault) is a sound per press; see pickVariant.
  noDup?: boolean;
}

/** One copy of a WAV that is currently in the air — what the never-stack rule (below)
 *  arbitrates over. `at` is where it is playing (null = a 2D sound, always at full
 *  audibility); `kill` cuts it short when a nearer source wins the file off it. */
interface ActiveFile {
  clip: Clip;
  at: SoundPos | null;
  kill: () => void;
}

/** Weapon/spell sounds embedded in a unit/missile/effect MODEL as SND event objects,
 *  resolved via AnimLookups (4-char code → label) → AnimSounds (label → clip). Categorised
 *  by the event code's leading letter: K = the unit's own attack/fire sound; M = a missile's
 *  launch/impact whoosh; A = an ability/effect sound. (D death is handled by the unit's
 *  sound-set label.) */
interface ModelSounds {
  attack: Clip[]; // K events — the unit's fire sound (played at the swing's damage point)
  launch: Clip[]; // M events whose label is a "…Launch"
  impact: Clip[]; // M events whose label is a "…Hit"/"…Impact" (or a single generic missile sound)
  ability: Clip[]; // A events — the sound the effect model itself plays when it appears
  death: Clip[]; // D events — what the model itself crashes with (a gate's SNDXDGAT → GateDeath)
  /** The A events again, keyed by their 4-char event code — because for a CAST the code is
   *  the ability's own, uppercased (`SNDXAEFK` on HeroWarden.mdx is `[AEfk]` Fan of Knives),
   *  and a model that carries several of them must be asked for the right one. */
  abilityByCode: Map<string, Clip>;
  /** The S events, keyed by code — the SPELL sounds a model plays as a clip of its own passes
   *  over them, which nothing else in this table can stand for. HealBottleMissile.mdx is why:
   *  its throw is `SNDxSHSL` on Birth (→ "HealingSprayLaunch" → HealingSprayBirth1.wav) and its
   *  burst `SNDXSHSI` on Death (→ "HealingSprayImpact" → HealingSprayDeath1.wav), and a bottle
   *  thrown at the GROUND never makes the weapon HIT that voices a missile's `impact` list. */
  spellByCode: Map<string, Clip>;
  /** WHEN each event fires, in model-global milliseconds, keyed by the same 4-char code.
   *  The MDX writes an event object's tracks on the one timeline its sequences are intervals
   *  on, so an event and the clip it belongs to can be paired by containment — which is how a
   *  looping sound (the builder's hammer, `AREP`) gets both its period and its phase without
   *  the renderer having to watch the instance's frame. See unitAnims.eventCycle. */
  eventTimes: Map<string, number[]>;
  /** EVERY SND event's clip, whatever its letter, by the same code — what a model says as its
   *  clips run when nothing else in the game speaks for it (playModelClipEvents). */
  clipByCode: Map<string, Clip>;
  /** The model's first `Birth` clip, as a model-global [start, end] — null when it has none.
   *  What playModelBirthSound pairs the events against. */
  birth: [number, number] | null;
  /** …and its first `Stand` and `Death` clips, the same way — what an effect OPENED on one of
   *  them plays its events against (SpellShieldCaster.mdx's `SNDXANSS` on Stand, the block;
   *  ReincarnationTarget.mdx's `SNDXAORE` on the Death a held effect ends on). */
  standWindow: [number, number] | null;
  deathWindow: [number, number] | null;
  /** …and of its "Death Spell", for the few units that blow themselves up. */
  deathSpellWindow: [number, number] | null;
}

/** A live `sound` handle the script started (StartSound). The nodes arrive a tick late —
 *  the WAV decodes async — so the entry is inserted the moment StartSound commits and
 *  acts as the cancellation token: dropping it from the map is what a StopSound during
 *  the decode does. */
interface ScriptVoice {
  src: AudioBufferSourceNode | null;
  gain: GainNode | null;
  panner: PannerNode | null;
}

/** One music track on the music bus (its own gain, so SetMusicVolume is live). */
interface Track {
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** AudioContext time at which the track's position 0 went out (see stopMusic). */
  startedAt: number;
}

/** StopSound(…, fadeOut) / a pre-empted music track ramp out over this. WC3's own
 *  fadeInRate/fadeOutRate (CreateSound's 5th/6th args) are in undocumented units — see
 *  stopScript — so we ramp over a fixed, short time rather than invent a curve. */
const FADE_SECONDS = 0.35;
const MUSIC_FADE_SECONDS = 1.5;

/** Point a positional sound's cone: SetSoundConeAngles(inside, outside, outsideVolume) +
 *  SetSoundConeOrientation(x, y, z) map 1:1 onto the Web Audio PannerNode's cone, with
 *  WC3's 0–127 outside volume scaled to the node's 0–1 outer gain. An inside angle of 0
 *  (the default, and what all but 3 of the bundled maps leave it at) means no cone at
 *  all — leave the node omnidirectional rather than collapse it to silence. */
function applyCone(p: PannerNode, s: ScriptSoundSpec): void {
  if (!s.coneInside || !s.coneOrient) return;
  p.coneInnerAngle = s.coneInside;
  p.coneOuterAngle = Math.max(s.coneInside, s.coneOutside);
  p.coneOuterGain = Math.max(0, Math.min(1, s.coneOutsideVolume / 127));
  const { x, y, z = 0 } = s.coneOrient;
  if (p.orientationX) {
    p.orientationX.value = x;
    p.orientationY.value = y;
    p.orientationZ.value = z;
  } else {
    p.setOrientation?.(x, y, z);
  }
}

/** The 3D listener frame, in WC3 world space (Z up). Position sits at the camera's
 *  ground focus; forward is the look direction (target←eye), up is world +Z. */
interface Listener {
  px: number;
  py: number;
  pz: number;
  fx: number;
  fy: number;
  fz: number;
}

// A parsed SLK plus a lowercase→actual row-name index for case-insensitive lookup.
interface Table {
  data: MappedData;
  index: Map<string, string>;
}

export class SoundBoard {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private tables = new Map<string, Table | null>();
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  /** Decoded-PCM footprint in bytes per cached path, once resolved — the LRU's eviction
   *  ledger for the budget above (AUDIO_BUFFER_BUDGET). Absent while a path is still being
   *  decoded or failed, which is exactly what makes it "not yet worth shedding". */
  private bufferBytes = new Map<string, number>();
  private buffersBytes = 0;
  private decoded = new Map<string, number>(); // path → seconds, once decoded (GetSoundFileDuration)
  private clips = new Map<string, Clip | null>(); // memoized "table|key" → clip
  // Active voice lines keyed by SOURCE (unit/building instance id). One line per
  // source at a time — distinct sources overlap; a source re-requesting while its
  // own line still plays is dropped. Source-less voices use a fresh voiceSeq key.
  private voices = new Map<string, AudioBufferSourceNode>();
  private voiceSeq = 0;
  /** Options → Sound → "Unit Responses:" = "Less frequent": the two global timers that space
   *  out the lines a player's click asks for (audio/responsePacing.ts). */
  readonly responsePacing = new ResponsePacing();
  /** Live voices per sound channel, oldest first — the budget CHANNEL_VOICES bounds and
   *  the queue a CHANNELFULLPREEMPT clip steals its slot from (see playPool). */
  private channelVoices = new Map<number, PoolVoice[]>();
  private loops = new Map<string, AudioBufferSourceNode>(); // active looping sounds by name
  /** setPathLoop's side of the never-stack rule: which loop key OWNS each looping WAV,
   *  the keys queued behind it, and what file each key is on (an owner or a waiter) —
   *  the stop call is given only the key. */
  private loopOwner = new Map<string, string>();
  private loopQueue = new Map<string, Array<{ key: string; at?: SoundPos; gain?: number }>>();
  private loopFile = new Map<string, string>();
  /** Every WAV currently in the air, at most one copy each — the never-stack rule
   *  (see pickVariant). Keyed by file path, since that is what "the same sound" means. */
  private playing = new Map<string, ActiveFile>();
  /** Named loops asked for while the AudioContext was still gated (see startPendingLoops). */
  private pendingLoops = new Map<string, { tag: string; group?: number }>();
  private muted = false;
  /** A match is still behind its loading screen — see `setLoadingGate`. */
  private loadingGate = false;
  private volume = 0.85;
  private listener: Listener | null = null; // last camera frame (for WANT3D panning)
  /** VolumeGroupSetVolume scales (0–1), one per SOUND_VOLUMEGROUP_* index. */
  private groups = new Array<number>(VOLUME_GROUPS).fill(1);
  /** The PLAYER's volumes (Options → Sound), kept apart from the script's `groups` above:
   *  a map's VolumeGroupSetVolume / VolumeGroupReset / SetMusicVolume belong to the map (a
   *  cinematic ducks UNITSOUNDS and puts it back with VolumeGroupResetImmediateBJ), and when
   *  both lived in one array the map's reset quietly handed the player full volume again.
   *  The two multiply. */
  private userGroups = new Array<number>(VOLUME_GROUPS).fill(1);
  private userMusic = 1;
  /** The script's own `sound` handles (campaign dialogue — Arthas, Gerard, the bandit lord —
   *  and every other CreateSound) belong to no volumegroup (see SOUND_GROUP), but they are
   *  still SOUND EFFECTS to the player, so the effects slider scales them through this bus. */
  private userScript = 1;
  private scriptBus: GainNode | null = null;
  /** Sounds a trigger script started (StartSound), keyed by its `sound` handle id, so
   *  StopSound / GetSoundIsPlaying / a moving attached sound can all find them again. */
  private scripts = new Map<number, ScriptVoice>();
  /** The map's music (SetMapMusic / PlayMusic) — one track at a time, advancing through
   *  the playlist as each finishes. `thematic` pre-empts it and restores it on End. */
  private music: Track | null = null;
  private musicList: string[] = [];
  private musicIndex = 0;
  private musicRandom = false;
  private musicVolume = 1; // SetMusicVolume, 0–1 (the native's 0–127 scaled)
  private musicPaused = false; // StopMusic — ResumeMusic restarts the list
  private musicCueing = false; // a track is decoding (see startPendingMusic)
  /** WC3 has exactly ONE music channel, and every music native (SetMapMusic / PlayMusic /
   *  PlayThematicMusic / StopMusic) is a bid to own it. Owning it has to be claimed
   *  SYNCHRONOUSLY, because our tracks are mp3s that decode asynchronously: between asking
   *  for a track and it starting there is a window in which `this.music` is still null, so
   *  a second start in that window stopped nothing and BOTH tracks reached src.start().
   *  Nothing then held the first one's node, so it played to the end, unstoppable, under
   *  the second. WarChasers opens exactly that way — main()'s `SetMapMusic("Music", true, 0)`
   *  cues the race playlist, and its init trigger's `PlayMusicBJ(gg_snd_Undead2)` cues
   *  Undead2 a millisecond later, while the first is still decoding. Hence a generation
   *  token: a start claims the channel the moment it is asked for, and a decode that lands
   *  against a stale token is discarded instead of played. */
  private musicGen = 0;
  /** The playlist's way back after a StopMusic — see stopMusic. */
  private musicReturn: ReturnType<typeof setTimeout> | null = null;
  private thematic: Track | null = null;
  /** The channel token of a thematic still DECODING, or -1 (`thematicActive`). */
  private thematicGen = -1;
  /** A thematic track cued while the loading gate was shut — see `setLoadingGate`. */
  private pendingThematic: { file: string; fromMs: number } | null = null;
  private skins: Map<string, Map<string, string>> | null = null;
  /** Which war3skins.txt section the music playlists come from — the LOCAL player's
   *  race, which is how melee gives an Orc player orc music (set by the host). */
  musicSkin = "Default";

  /** Fired when an acknowledgement VOICE actually starts (label + clip seconds) —
   *  the host drives the 3D portrait's talk animation off this. */
  onVoiceStart: ((label: string, durationSec: number) => void) | null = null;

  /** Where a sound's bytes are read from: the install, with the running MAP's own archive
   *  layered on top (see mountMap). Starts as the install alone. */
  private vfs: DataSource;

  constructor(private install: DataSource) {
    this.vfs = install;
    this.loadTables();
    onEditionChange(() => this.relearn());
  }

  /** Another game underfoot (a whole-game mod chosen, src/mods/games.ts): what was read of the last
   *  one is let go. The two editions share their sounds, and a match's data set has none. */
  private relearn(): void {
    const now = playedGame()?.id ?? null;
    if (now === this.game) return;
    this.game = now;
    this.skins = null;
    this.wavFolders = null;
    this.buffers.clear();
    this.decoded.clear();
    this.bufferBytes.clear();
    this.buffersBytes = 0;
    this.soundCache.clear();
    this.modelSounds.clear();
    this.loadTables();
  }
  private game: string | null = playedGame()?.id ?? null;

  private loadTables(): void {
    for (const [tag, path] of [["ack", ACK_TABLE], ["anim", ANIM_TABLE], ["combat", COMBAT_TABLE], ["ui", UI_TABLE], ["ambience", AMBIENCE_TABLE], ["animlookups", ANIMLOOKUPS_TABLE], ["ability", ABILITY_TABLE], ["dialog", DIALOG_TABLE]] as const) {
      this.tables.set(tag, this.loadTable(path));
    }
  }

  /**
   * Mount the running map's archive over the install, or `null` to take it back off.
   *
   * A map's IMPORTED sounds live in the map, not in the game — `war3mapImported\…` is a path
   * inside the `.w3x`, and the file search order WC3 uses puts the map archive first. We only
   * ever looked in the install, so `CreateSound("war3mapImported\\HalloweenMusic.wav")` found
   * nothing and every imported clip a custom map plays was silent: Extreme Candy War's intro
   * music, its bats, its wolves, all 27 of its imported WAVs. Layered rather than swapped, so
   * a map that names a stock path still gets the stock file.
   */
  mountMap(map: DataSource | null): void {
    // The decoded clips are cached by PATH, and a map (a custom campaign, through its chapter's
    // fallback) may hold its own file at a STOCK path: "TROLL CAMPAIGN" re-voices the Footman,
    // the Archer and a dozen heroes by importing `Units\Human\Footman\FootmanWarcry1.wav` and
    // the rest. A clip either archive holds is dropped as the layers change, or the stock voice
    // decoded in an earlier match keeps answering in the campaign — and the campaign's in the
    // next melee game. Everything else stays warm.
    const before = this.mapLayer;
    this.mapLayer = map;
    for (const path of [...this.buffers.keys()]) {
      if (!before?.exists(path) && !map?.exists(path)) continue;
      this.buffers.delete(path);
      this.decoded.delete(path);
      const bytes = this.bufferBytes.get(path);
      if (bytes !== undefined) {
        this.bufferBytes.delete(path);
        this.buffersBytes -= bytes;
      }
    }
    // What was FOUND through the layers — the WAVs beside a model, the events inside one — is
    // found again on demand: a map's own model at a stock path carries its own.
    if (before !== map) {
      this.soundCache.clear();
      this.modelSounds.clear();
    }
    this.vfs = map ? new LayeredDataSource([map, this.install]) : this.install;
  }
  private mapLayer: DataSource | null = null;

  private loadTable(path: string): Table | null {
    const bytes = this.vfs.rawBytes(path);
    if (!bytes) return null;
    const m = new MappedData();
    m.load(decodeGameText(bytes));
    const index = new Map<string, string>();
    for (const k of Object.keys((m as unknown as { map: Record<string, unknown> }).map ?? {})) index.set(k.toLowerCase(), k);
    return { data: m, index };
  }

  /** Resume the AudioContext from a user gesture (browsers block autoplay until
   *  the first interaction). Safe to call repeatedly; creates the context lazily. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
      this.scriptBus = this.ctx.createGain();
      this.scriptBus.gain.value = this.userScript;
      this.scriptBus.connect(this.master);
      this.applyListener(); // push the camera frame captured before the first gesture
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().then(() => {
        this.applyListener(); // a context that was not running was not being told where the camera is
        this.startPending();
      });
    } else this.startPending();
  }

  /**
   * The match is BUILT but has not begun: a loading screen is still up, and nothing behind it
   * may be heard (see `startGame` in src/main.ts).
   *
   * The map's own script cues the soundtrack from `main()` — `SetMapMusic` runs while the bar
   * is still moving — and every unit it spawns lands with a sound, so a world set up before
   * the screen comes down plays its opening bars TO the screen. That was the whole complaint:
   * the game was plainly already running behind a picture that said "L O A D I N G".
   *
   * Modelled on the gate the browser's autoplay policy already put here — `audible()` answers
   * both questions at once, so a one-shot is DROPPED and a standing request (the map's
   * playlist, a looping ambience) survives as a PENDING one and starts when the gate opens.
   * A gate of our own rather than `ctx.suspend()`, which looks equivalent and is not: the
   * menu's music is fading out as the load begins, and a suspended context freezes that ramp
   * where it stands and finishes it on resume — the menu's last second of music playing over
   * the first second of the match.
   */
  setLoadingGate(on: boolean): void {
    if (this.loadingGate === on) return;
    this.loadingGate = on;
    if (!on) this.unlock(); // …which drains everything cued while the screen was up
  }

  /** Can a sound start right now? The autoplay gate and the loading gate in one question, and
   *  the place every play path asks it — a match building behind a loading screen is silent
   *  for the same reason a page nobody has clicked yet is. */
  private audible(): boolean {
    if (this.loadingGate) return false;
    this.unlock();
    return !!this.ctx && !!this.master && this.ctx.state === "running";
  }

  /** Everything that was asked for while the autoplay gate was still shut. */
  private startPending(): void {
    if (this.loadingGate) return; // …and it stays pending until the loading screen comes down
    const thematic = this.pendingThematic;
    this.pendingThematic = null;
    // A thematic PRE-EMPTS the playlist, so a load that cued both starts only the theme — and
    // the playlist comes back on its own when the theme ends (playThematicMusic's `onended`).
    if (thematic) this.playThematicMusic(thematic.file, thematic.fromMs);
    else this.startPendingMusic();
    this.startPendingLoops();
  }

  /** The map's music is cued from the script — `SetMapMusic` runs inside `main()`, long
   *  before the player has touched anything — so on a cold load the AudioContext is still
   *  suspended by the browser's autoplay gate and the track can't start. Without this the
   *  music was simply lost: the cue had already happened and nothing ever retried it.
   *  So the playlist survives the gate and starts on the first gesture instead. */
  private startPendingMusic(): void {
    if (this.ctx?.state !== "running") return;
    if (this.musicList.length && !this.music && !this.musicCueing && !this.thematic && !this.musicPaused) this.startMusicTrack();
  }

  /** Position the 3D audio listener at the camera's ground focus (`target`), facing
   *  the look direction (target←eye). Called every frame by the renderer; WANT3D
   *  clips (combat, deaths, spell casts) then pan + attenuate around it, while UI
   *  sounds and the commanded unit's voice stay centered (2D). */
  setListener(target: ArrayLike<number>, eye: ArrayLike<number>): void {
    let fx = target[0] - eye[0];
    let fy = target[1] - eye[1];
    let fz = target[2] - eye[2];
    const len = Math.hypot(fx, fy, fz) || 1;
    fx /= len;
    fy /= len;
    fz /= len;
    // Only a camera that MOVED is worth telling the mixer about. Writing an AudioParam's
    // `.value` is not a field store: it schedules a set-value event on that param's timeline,
    // and the timeline is only trimmed as the audio thread renders past it. Nine of them a
    // frame, every frame, for a camera that is mostly standing still — and on a context that
    // is not rendering (no gesture yet, a headless or muted browser) the list never shrinks
    // and every insert walks it, which measured as a THIRD of all main-thread time twenty
    // minutes into a match.
    const l = this.listener;
    if (l && l.px === target[0] && l.py === target[1] && l.pz === target[2] && l.fx === fx && l.fy === fy && l.fz === fz) return;
    this.listener = { px: target[0], py: target[1], pz: target[2], fx, fy, fz };
    this.applyListener();
    if (this.loopOwner.size) this.reachLoops();
  }

  private applyListener(): void {
    const L = this.ctx?.listener;
    const f = this.listener;
    if (!L || !f) return;
    // …and a context that is not rendering is not listening: the frame is kept in `listener`
    // and pushed when it starts (`unlock` resumes it and calls back here).
    if (this.ctx!.state !== "running") return;
    // Modern API sets AudioParams; older Safari uses the deprecated setter pair.
    if (L.positionX) {
      L.positionX.value = f.px;
      L.positionY.value = f.py;
      L.positionZ.value = f.pz;
      L.forwardX.value = f.fx;
      L.forwardY.value = f.fy;
      L.forwardZ.value = f.fz;
      L.upX.value = 0;
      L.upY.value = 0;
      L.upZ.value = 1; // WC3 world space is Z-up
    } else {
      L.setPosition?.(f.px, f.py, f.pz);
      L.setOrientation?.(f.fx, f.fy, f.fz, 0, 0, 1);
    }
  }

  /**
   * A cheap census for the session performance log (src/dev/perfLog.ts), read once a second.
   *
   * Audio earns its own row there because it is one of the few things a long match can
   * accumulate SILENTLY: `buffers` is a decoded-PCM cache (grown, then held against the
   * AUDIO_BUFFER_BUDGET by LRU eviction), and a voice or a loop that is never retired holds
   * a live graph node the mixer keeps summing. Neither is visible in a frame breakdown —
   * the cost lands on the audio thread — so the only way to see it is to count it.
   */
  perfCounts(): Record<string, number> {
    let pooled = 0;
    for (const v of this.channelVoices.values()) pooled += v.length;
    return {
      voices: this.voices.size + pooled,
      loops: this.loops.size + this.scripts.size,
      playing: this.playing.size,
      audioBuffers: this.buffers.size,
      audioBufferMB: Math.round(this.buffersBytes / (1024 * 1024)), // decoded PCM against the budget
    };
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : this.volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && !this.muted) this.master.gain.value = this.volume;
  }

  /** Ramp EVERYTHING this board plays — music, ambience, clicks — down to silence over `ms`: the
   *  way out of the program (main.ts `quitGame`). `restoreOutput` undoes it. */
  fadeOutput(ms: number): void {
    if (!this.ctx || !this.master) return;
    const gain = this.master.gain;
    const now = this.ctx.currentTime;
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + ms / 1000);
  }

  /** Bring the output back to the player's own volume after a `fadeOutput`. */
  restoreOutput(): void {
    if (!this.ctx || !this.master) return;
    this.master.gain.cancelScheduledValues(0);
    this.master.gain.setValueAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime);
  }

  /** Play a unit voice line (or death cry). Voice acknowledgements are exclusive
   *  PER SOURCE (a unit/building instance): a given `source`'s line is dropped
   *  while its own previous line still plays, but different sources overlap. Pass
   *  the emitting unit's instance id as `source`; omit it for a fire-and-forget
   *  line (e.g. a just-trained unit's "Ready") that should always overlap. Deaths
   *  go through the overlapping death pool (capped).
   *  @returns whether a NEW voice line actually started — false if it was dropped
   *  because the source is still talking (or is unready/has no such clip). Callers use
   *  this to advance the What→Pissed streak by lines *heard*, not clicks. Death always
   *  returns false (it's a pooled cry, not a per-source voice). */
  play(label: string, category: SoundCategory, at?: SoundPos, source?: string | number, body: PaceBody = "unit"): boolean {
    if (!label) return false;
    if (category === "Death") {
      this.playPool(this.resolve("anim", label + "Death"), "death", at);
      return false;
    }
    // "Less frequent" (audio/responsePacing.ts): a selection or order line waits out its
    // global timer — a building's and a unit's are separate (`body`) — and a line actually
    // begun starts it. Every other category passes through.
    if (!this.responsePacing.allows(category, body)) return false;
    const started = this.playVoice(label, category, source);
    if (started) this.responsePacing.heard(category, body);
    return started;
  }

  /** Play a weapon-impact / chop clang: `<weapon><material>` (MetalMediumSlice+Flesh,
   *  AxeMediumChop+Wood, …). No-op for weaponless entries (`weap` empty/"_"). */
  playImpact(weaponSound: string, targetArmor: string, at?: SoundPos): void {
    if (!weaponSound || weaponSound === "_" || !targetArmor) return;
    this.playPool(this.resolve("combat", weaponSound + targetArmor), "impact", at);
  }

  /** Play a missile's launch/impact whoosh. Authentic source: the missile model's own
   *  SND "M" event objects (AnimLookups→AnimSounds), which frequently point at a WAV in
   *  a DIFFERENT folder than the model — e.g. FrostWyrmMissile.mdx's sound lives in the
   *  FireBallMissile folder, so a scan of the model's own folder finds nothing. Falls
   *  back to a keyword folder scan for the rare missile that carries no SND event but
   *  does ship a launch/impact WAV alongside its model. */
  playMissile(missileArt: string, kind: "launch" | "impact", at?: SoundPos): void {
    if (!missileArt) return;
    const ms = this.resolveModelSounds(missileArt);
    // A LAUNCH is the missile's Birth starting, so the SPELL events parked in it play too, beside
    // the M/A throw below: HealBottleMissile.mdx keys `SNDXANSM` (StrongDrinkMissile1.wav, the
    // bottle's whoosh) AND `SNDxSHSL` (HealingSprayBirth1.wav) on the same frame, 2033. Its
    // impact half is played where the burst is (mapViewer.impactProjectile), not here: this
    // method's impact is a weapon HIT's, and a bottle thrown at the ground never makes one.
    if (kind === "launch") this.playModelSpellEventsIn(missileArt, "birth", at);
    const clips = kind === "launch" ? ms.launch : ms.impact;
    if (clips.length) {
      this.playPool(clips[(Math.random() * clips.length) | 0], "impact", at);
      return;
    }
    // Fallback: no SND event on the model — scan its folder for a matching WAV.
    const suffixes =
      kind === "impact"
        ? ["Death", "Impact", "MissileDeath", "MissileImpact", "Hit1", "Hit2", "Hit3", "Hit", "Target1", "MissileHit1", "1", "2", "3", ""]
        : ["Launch1", "Launch2", "Launch3", "Launch", "MissileLaunch1", "Attack1", "Attack2", "Attack", "1", "2", "3", ""];
    const paths = this.folderSounds(kind, missileArt, suffixes);
    // Folder WAVs carry no SLK metadata, so mark them WANT3D with WC3's typical
    // combat distances (min 600 / max 10000) — a missile whoosh is a world sound.
    // This clip stands in for the SND "M" event the model didn't carry, so budget it on
    // the channel that event would have resolved to (AnimSounds = 11) and let it preempt
    // the way all but a handful of that table's rows do.
    if (paths.length) this.playPool({ paths, gain: 0.7, pitch: 1, pitchVar: 0.06, threeD: true, refDist: 600, maxDist: 10000, cutoff: 3000, channel: 11, preempt: true }, "impact", at);
  }

  /** Play a unit's own attack/fire sound — the SND "K" event embedded in its model
   *  (Rifleman gunshot, Mortar boom, dragon breath, tower fire), fired at the swing's
   *  damage point. No-op for melee units whose model carries no such event: their
   *  audible attack is the weapon-impact clang (playImpact), not a fire sound. */
  playModelAttack(modelArt: string, at?: SoundPos): void {
    if (!modelArt) return;
    const clips = this.resolveModelSounds(modelArt).attack;
    if (clips.length) this.playPool(clips[(Math.random() * clips.length) | 0], "impact", at);
  }

  /** Play the HAMMER a worker's model swings while it builds or repairs — the SND `AREP`
   *  event object every builder in the game carries (Peasant.mdx, Peon.mdx), resolved through
   *  the same chain a gunshot is: AnimLookups `AREP` → AnimSounds `Repair` →
   *  Abilities\Spells\Other\Repair\PeonRepair1-3.wav, three variants at ±10 % pitch.
   *
   *  On the "impact" channel rather than the uncapped "spell" one, because that is what the
   *  row itself asks for: `Repair` is an AnimSounds row on channel 11 with CHANNELFULLPREEMPT,
   *  so it is budgeted against the other world clangs and steals a slot when they are full —
   *  the same treatment playModelAttack gives a rifle.
   *  @returns whether the model carried the event (and the blow was cued). */
  playRepairBlow(modelArt: string, at?: SoundPos): boolean {
    if (!modelArt) return false;
    const clip = this.resolveModelSounds(modelArt).abilityByCode.get(REPAIR_EVENT);
    if (!clip) return false;
    this.playPool(clip, "impact", at);
    return true;
  }

  /** The model-global times (ms) at which `modelArt` fires its `AREP` hammer — one per work
   *  clip the event is parked in. Empty for a model that carries none, which is the authentic
   *  silence rather than a gap: the Acolyte authors no such event (it summons and walks away)
   *  and neither does the Wisp. Paired with the clip's own interval by unitAnims.eventCycle. */
  repairBlowTimes(modelArt: string): number[] {
    return (modelArt ? this.resolveModelSounds(modelArt).eventTimes.get(REPAIR_EVENT) : undefined) ?? [];
  }

  /** Play the crash a MODEL carries for its own death — the SND "D" event object. For the
   *  things with no sound set to ask instead: every gate in the game holds `SNDXDGAT` →
   *  AnimLookups `DGAT` → AnimSounds `GateDeath` → GateEpicDeath.wav, fired 33 ms into its
   *  `death` clip, and its `DestructableData` row's own `deathSnd` column is empty.
   *  @returns whether the model carried such an event (and the clip was cued). */
  playModelDeath(modelArt: string, at?: SoundPos): boolean {
    if (!modelArt) return false;
    const clips = this.resolveModelSounds(modelArt).death;
    if (!clips.length) return false;
    this.playPool(clips[(Math.random() * clips.length) | 0], "impact", at);
    return true;
  }

  /** Play an `AnimSounds.slk` label at a world position. A LABEL, not a path: the row
   *  carries the WAVs, their folder and the 3D metadata (`CrateDeath` →
   *  Sound\Destructibles\CrateDeath1.wav, WANT3D, min 600 / max 10000). This is what a
   *  destructible's `deathSnd` column names. */
  playAnimSound(label: string, at?: SoundPos): void {
    if (label) this.playPool(this.resolve("anim", label), "impact", at);
  }

  /** Play the sound an EFFECT MODEL carries itself — an SND "A" event object, fired by
   *  WC3 at the moment that model's clip plays. This is the authentic chain and beats any
   *  folder guess: Flame Strike's warning vortex (FlameStrikeTarget.mdx) holds SND…AHFT →
   *  AnimLookups → AnimSounds "FlameStrikeTarget" → FlameStrikeTargetWaveNonLoop1.wav,
   *  while its pillar (FlameStrike1.mdx) holds SND…AHFS → FlameStrikeBirth1.wav. Both WAVs
   *  sit in the same folder, so a folder scan can only guess between them.
   *  @returns whether the model carried such an event (and the clip was cued). */
  playModelSound(art: string, at?: SoundPos): boolean {
    if (!art) return false;
    const clips = this.resolveModelSounds(art).ability;
    if (!clips.length) return false;
    this.playPool(clips[(Math.random() * clips.length) | 0], "spell", at);
    return true;
  }

  /**
   * Play the SND event a model carries FOR ONE NAMED ABILITY, if it carries it.
   *
   * WC3 fires a cast's sound off an event object keyed into the animation that is playing it,
   * and the event's 4-char code IS the ability's code, uppercased — `SNDXAEFK` on
   * HeroWarden.mdx is `[AEfk]`, `SNDXAEBL` on BlinkCaster.mdx is `[AEbl]`. That matters
   * because the event does not always live on the SPELL's art: Fan of Knives keys it into
   * the Warden HERSELF, and its WAV lives with her rather than with the spell —
   *
   *     AnimLookups.slk  AEFK        → SoundLabel "FanOfKnives"
   *     AnimSounds.slk   FanOfKnives → FanOfKnives.wav, DirectoryBase Units\NightElf\HeroWarden\
   *
   * — so no amount of scanning `Abilities\Spells\NightElf\FanOfKnives\` can reach it. That
   * folder holds only the three MissileHit WAVs, and "any wav in the effect folder" (the last
   * resort in playSpellSound) was handing one of those to the cast: Fan of Knives announced
   * itself with the sound of a knife landing.
   */
  /**
   * Play every ability SND event a model parks in the frame window [from, to] — what the
   * engine does as a clip it is driving passes over them. For an effect whose clips WE start
   * (a carrier: CycloneTarget.mdx fires `SNDXACYB` → "CycloneBirth" → CycloneBirth1.wav on the
   * first frame of Birth, and `SNDXACYD` → CycloneDeath1.wav on the first frame of Death).
   */
  /**
   * A model ARRIVING: the ability events parked inside its own Birth clip, and only those —
   * falling back to playModelSound for a model whose Birth carries none. The Tornado is why:
   * TornadoElemental.mdx keys `SNDXACYB` (CycloneBirth1.wav) on Birth and `SNDXACYD`
   * (CycloneDeath1.wav) on Death, and "any A event" drew the Death one for half its summons.
   */
  playModelBirthSound(modelArt: string, at?: SoundPos): boolean {
    const b = modelArt ? this.resolveModelSounds(modelArt).birth : null;
    if (b && this.playModelEventsIn(modelArt, b[0], b[1], at)) return true;
    return this.playModelSound(modelArt, at);
  }

  /** The frame window of a model's Birth clip, for a caller that walks it on its own clock
   *  and asks playModelEventsIn about each slice (a flare's four SND events). */
  modelBirthWindow(modelArt: string): [number, number] | null {
    return modelArt ? this.resolveModelSounds(modelArt).birth : null;
  }

  /** …and of a named clip of an effect: the Stand it is opened on, or the Death a held one
   *  ends on. */
  modelClipWindow(modelArt: string, clip: "birth" | "stand" | "death"): [number, number] | null {
    if (!modelArt) return null;
    const ms = this.resolveModelSounds(modelArt);
    return clip === "stand" ? ms.standWindow : clip === "death" ? ms.deathWindow : ms.birth;
  }

  playModelEventsIn(modelArt: string, from: number, to: number, at?: SoundPos): boolean {
    if (!modelArt) return false;
    const ms = this.resolveModelSounds(modelArt);
    let played = false;
    for (const [code, times] of ms.eventTimes) {
      const clip = ms.abilityByCode.get(code);
      if (!clip || !times.some((t) => t >= from && t <= to)) continue;
      this.playPool(clip, "spell", at);
      played = true;
    }
    return played;
  }

  /** …and EVERY event in the window, whatever its letter: a script's effect, whose model is the
   *  only voice it has (MapViewerScene.soundSpecialFx). */
  playModelClipEvents(modelArt: string, from: number, to: number, at?: SoundPos): void {
    if (!modelArt) return;
    const ms = this.resolveModelSounds(modelArt);
    for (const [code, clip] of ms.clipByCode) {
      if (ms.eventTimes.get(code)?.some((t) => t >= from && t <= to)) this.playPool(clip, "spell", at);
    }
  }

  /** Play every S (spell) event a model parks in one of its own clips — what the engine does
   *  as that clip runs (see ModelSounds.spellByCode). Today the caller is a missile BURSTING:
   *  its Death clip is played where it lands (mapViewer.impactProjectile), whether or not
   *  it landed on anybody, and the bottle a Healing Spray wave throws carries the wave's
   *  splash there. A model with no such event is silent here and nothing changes for it. */
  playModelSpellEventsIn(modelArt: string, clip: "birth" | "death", at?: SoundPos): boolean {
    if (!modelArt) return false;
    const ms = this.resolveModelSounds(modelArt);
    const w = clip === "birth" ? ms.birth : ms.deathWindow;
    if (!w || !ms.spellByCode.size) return false;
    let played = false;
    for (const [code, c] of ms.spellByCode) {
      if (!(ms.eventTimes.get(code) ?? []).some((t) => t >= w[0] && t <= w[1])) continue;
      this.playPool(c, "spell", at);
      played = true;
    }
    return played;
  }

  /** Every sound a unit's "Death Spell" clip passes over: the Batrider's `SNDXAUCO` →
   *  "UnstableConcoction" (TrollBatriderSuicideAttack1.wav), the Goblin Sapper's `SNDxDGSP`. False when the
   *  model has no such clip or parks nothing in it. */
  playModelDeathSpell(modelArt: string, at?: SoundPos): boolean {
    if (!modelArt) return false;
    const ms = this.resolveModelSounds(modelArt);
    const w = ms.deathSpellWindow;
    if (!w) return false;
    let played = false;
    for (const [code, c] of ms.clipByCode) {
      if (!(ms.eventTimes.get(code) ?? []).some((t) => t >= w[0] && t <= w[1])) continue;
      this.playPool(c, "spell", at);
      played = true;
    }
    return played;
  }

  playModelAbilityEvent(modelArt: string, code: string, at?: SoundPos): boolean {
    if (!modelArt || !code) return false;
    const clip = this.resolveModelSounds(modelArt).abilityByCode.get(code.toUpperCase());
    if (!clip) return false;
    this.playPool(clip, "spell", at);
    return true;
  }

  /**
   * Play the sound AnimLookups files under an ABILITY CODE itself — `AIMA` → "ManaPotion",
   * `AIRE` → "RestorationPotion" — whether or not any model carries that event. False when the
   * table has no row for the code.
   */
  playAbilityCodeSound(code: string, at?: SoundPos): boolean {
    const label = code ? this.animLabel(code.toUpperCase()) : null;
    const clip = label ? this.resolve("anim", label) : null;
    if (!clip) return false;
    this.playPool(clip, "spell", at);
    return true;
  }

  /** Play one WAV by PATH as a world spell sound — a cue no table names and no folder scan can
   *  pick out (Polymorph's `PolymorphTarget1.wav` vs `PolymorphTargetAir1.wav`, side by side). */
  playSpellFile(path: string, at?: SoundPos): void {
    if (!path || !this.vfs.exists(path)) return;
    this.playPool({ paths: [path], ...EFFECT_WAV_META }, "spell", at);
  }

  /** Play a spell's cast/effect sound. Prefers the effect model's own embedded SND "A"
   *  event (see playModelSound), and only then falls back to a WAV that ships in the
   *  effect model's folder (HolyBoltSpecialArt.mdx → HolyBolt.wav, HealTarget.mdx →
   *  HealTarget.wav, AvatarCaster.mdx → Avatar.wav, …), then a curated fallback path.
   *
   *  `bed` is the WAV the cast's own FIELD is already looping (updateFieldLoops), if any, and
   *  it is never the cast's sound as well. It lies in the same folder, so a spell whose folder
   *  holds nothing else — Cloud: CloudOfFog\CloudOfFogLoop1.wav, and a model with no event —
   *  opened by playing its own bed over its own bed, once more for every caster of it. */
  playSpellSound(arts: string[], fallback?: string, at?: SoundPos, bed = ""): void {
    // The model ARRIVING (playModelBirthSound): its Birth clip's events, and only those. A cast
    // is the moment an effect model is born, and a three-act buff model parks its END in the
    // same file — DivineShieldTarget.mdx keys `SNDXAHDI` (DivineShield.wav) at Birth and
    // `SNDXAHDD` (PaladinDivineShieldDeath1.wav) at Death — so "any event the model carries"
    // was a coin toss, and half of every Potion of Invulnerability and every Divine Shield
    // pressed played the bubble POPPING instead of going up.
    for (const art of arts) if (art && this.playModelBirthSound(art, at)) return;
    // As with missiles, effect-folder WAVs have no SLK row — treat them as WANT3D
    // world sounds so a spell cast pans + attenuates from where it's cast.
    const meta = EFFECT_WAV_META;
    // A cast sound is player-initiated and one-per-cast — route it through the
    // uncapped "spell" channel, NOT the shared weapon-impact pool. That pool sits
    // at its MAX_IMPACTS cap all through a fight, so casting a spell mid-combat
    // (Thunder Clap, etc.) used to be silently dropped after the first time the
    // slots filled — "plays once, then never again" (issue #23). WC3 always plays them.
    for (const art of arts) {
      if (!art) continue;
      // "2"/"3" pick up the numbered variants WC3 ships for a repeated effect sound
      // (BlizzardTarget1/2/3.wav) — playPool then picks one at random per cast/wave.
      // "Birth"/"Birth1" are the other half of WC3's naming for a cast sound — the spells
      // that name their WAV after the moment the effect is BORN rather than after the model
      // (Abilities\Spells\Undead\Sleep\SleepBirth1.wav, Blink\BlinkBirth1.wav,
      // Voodoo\BigBadVoodooSpellBirth1.wav, HealingSpray\HealingSprayBirth1.wav). Without
      // them those spells cast in silence: nothing in their folder matches base or "1".
      const paths = this.folderSounds("cast", art, ["", "1", "2", "3", "Cast", "Target", "Caster", "Birth", "Birth1", "Birth2", "Death"])
        .filter((p) => !bed || p.toLowerCase() !== bed.toLowerCase());
      if (paths.length) {
        this.playPool({ paths, ...meta }, "spell", at);
        return;
      }
    }
    if (fallback && this.vfs.exists(fallback)) this.playPool({ paths: [fallback], ...meta }, "spell", at);
  }

  private soundCache = new Map<string, string[]>();
  /** Resolve WAV variants living in a model's own folder, keyed off the model base
   *  and the folder name (WC3 naming isn't consistent — ArrowMissile.mdx →
   *  ArrowImpact.wav uses the folder name, HealTarget.mdx → HealTarget.wav the base). */
  private folderSounds(kind: string, art: string, suffixes: string[]): string[] {
    const cacheKey = `${kind}|${art}`;
    const cached = this.soundCache.get(cacheKey);
    if (cached) return cached;
    const out: string[] = [];
    const m = /^(.*[\\/])([^\\/]+)\.mdx$/i.exec(art);
    if (m) {
      const folder = m[1];
      const base = m[2];
      const folderName = folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? base;
      for (const b of base === folderName ? [base] : [base, folderName]) {
        for (const s of suffixes) {
          const p = `${folder}${b}${s}.wav`;
          if (this.vfs.exists(p)) out.push(p);
        }
        if (out.length) break;
      }
      // Fallback: many missile folders name their WAVs after the HERO, not the
      // model — BloodElfMissile\BloodMageRangedAttack.wav, KeeperGroveMissile\
      // KeeperOfTheGroveMissileLaunch1.wav, ShadowHunterMissile\HeroShadow…Hit1.wav.
      // The exact base is undiscoverable, so scan the folder (from the MPQ listfile)
      // for any .wav whose name matches this launch/impact/cast phase by keyword.
      if (!out.length) out.push(...this.scanFolderWavs(folder, kind));
    }
    this.soundCache.set(cacheKey, out);
    return out;
  }

  private modelSounds = new Map<string, ModelSounds>();
  /** Resolve a model's embedded sounds — the SND event objects WC3 fires during the
   *  attack/flight/effect animation. The 4-char event code (e.g. "KRIF") maps through
   *  AnimLookups (→ SoundLabel) then AnimSounds (→ WAVs + 3D metadata). Cached per model
   *  path — the MDX is parsed once, lazily on first use. We take K (a unit's fire sound),
   *  M (a missile's launch/impact), A (an effect model's own spell sound) and D (death).
   *  A UNIT's death cry comes from its sound-set label instead and never reaches here; D is
   *  read for the things that HAVE no sound set — the map's destructibles, where the model
   *  is the only place the crash is written down (see playModelDeath). */
  private resolveModelSounds(modelArt: string): ModelSounds {
    const key = modelArt.toLowerCase();
    const cached = this.modelSounds.get(key);
    if (cached) return cached;
    const out: ModelSounds = { attack: [], launch: [], impact: [], ability: [], death: [], abilityByCode: new Map(), spellByCode: new Map(), eventTimes: new Map(), clipByCode: new Map(), birth: null, standWindow: null, deathWindow: null, deathSpellWindow: null };
    this.modelSounds.set(key, out); // memoize up-front so a missing/broken model isn't re-parsed
    const bytes = this.vfs.rawBytes(modelArt);
    if (!bytes) return out;
    let model: MdlxModel;
    try {
      model = new MdlxModel();
      model.load(bytes);
    } catch {
      return out; // unparseable model — stay silent rather than throw mid-combat
    }
    const birth = model.sequences.find((q) => /^birth/i.test(q.name));
    if (birth) out.birth = [birth.interval[0], birth.interval[1]];
    const stand = model.sequences.find((q) => /^stand/i.test(q.name));
    if (stand) out.standWindow = [stand.interval[0], stand.interval[1]];
    // Not the "Death Spell" a self-destroying unit goes by: the Sapper lists that one first (unitAnims.ts `death`).
    const death = model.sequences.find((q) => /^death(?!\s*spell)/i.test(q.name)) ?? model.sequences.find((q) => /^death/i.test(q.name));
    if (death) out.deathWindow = [death.interval[0], death.interval[1]];
    const spell = model.sequences.find((q) => /^death\s*spell/i.test(q.name));
    if (spell) out.deathSpellWindow = [spell.interval[0], spell.interval[1]];
    for (const evt of model.eventObjects) {
      // Event-object names are "SND" + a 1-char separator + a 4-char code ("SNDXKRIF").
      if (evt.name.substring(0, 3) !== "SND") continue;
      // TRIMMED: some models pad the name — CycloneTarget.mdx's are "SNDXACYB " and
      // "SNDXACYD ", and with the space kept the code missed its AnimLookups row and the
      // Cyclone's birth and death sounds were silent.
      const id = evt.name.substring(4).trim();
      const label = this.animLabel(id);
      if (!label) continue;
      const clip = this.resolve("anim", label); // AnimSounds row → clip (vol/pitch/3D/dist)
      if (!clip) continue;
      const code = id.toUpperCase();
      const times = out.eventTimes.get(code) ?? out.eventTimes.set(code, []).get(code)!;
      for (const t of evt.tracks) times.push(t); // one track per clip the event is parked in
      out.clipByCode.set(code, clip);
      const cat = id[0]; // K = attack, M = missile, D = death, A = ability, S = spell
      if (cat !== "K" && cat !== "M" && cat !== "A" && cat !== "D" && cat !== "S") continue;
      // An S event is played ONLY by the clip it is parked in (playModelSpellEventsIn), and
      // joins none of the lists below: those are answered by other paths (a weapon's hit, a
      // cast), each of which already has its own sound, and an S event added to them would be
      // a second voice on a moment that has one — or, on a missile's `launch`, a coin toss
      // against the M/A events parked beside it.
      if (cat === "S") {
        out.spellByCode.set(code, clip);
        continue;
      }
      // A MISSILE's throw and hit are the events parked in its Birth and its Death, whatever
      // letter they carry: the clip is what says WHEN the engine plays them. ChimaeraLightning
      // Missile.mdx is why it must be the clip and not the letter — its throw is `SNDXKFAR` at
      // 1100 (Birth: HeroFarSeerAttack1) and its hit `SNDXAOLB` at 1467 (Death: LightningBolt
      // .wav), a K and an A, so read by letter alone the Chimaera's every ground shot was
      // silent. ChimaeraAcidMissile.mdx parks its M events the same way (MCAL in Birth, MCAH in
      // Death). Only an M event in neither clip falls back on its label.
      const inClip = (w: [number, number] | null) => !!w && Array.from(evt.tracks).some((t) => t >= w[0] && t <= w[1]);
      const atLaunch = inClip(out.birth);
      const atHit = !atLaunch && inClip(out.deathWindow);
      if (atLaunch) out.launch.push(clip);
      else if (atHit) out.impact.push(clip);
      if (cat === "K") out.attack.push(clip);
      else if (cat === "D") out.death.push(clip);
      else if (cat === "A") {
        out.ability.push(clip);
        out.abilityByCode.set(code, clip);
      }
      else if (atLaunch || atHit) continue; // an M event already placed by its clip
      else if (/launch/i.test(label)) out.launch.push(clip);
      else out.impact.push(clip); // "…Hit"/"…Impact", or a single generic missile sound
    }
    return out;
  }

  // Lazy index: lowercased folder path → the .wav files the listfile knows it holds.
  private wavFolders: Map<string, string[]> | null = null;
  private wavIndex(): Map<string, string[]> {
    if (this.wavFolders) return this.wavFolders;
    const idx = new Map<string, string[]>();
    for (const name of this.vfs.list()) {
      if (!/\.wav$/i.test(name)) continue;
      const p = name.replace(/\//g, "\\");
      const slash = p.lastIndexOf("\\");
      if (slash < 0) continue;
      const folder = p.slice(0, slash + 1).toLowerCase();
      (idx.get(folder) ?? idx.set(folder, []).get(folder)!).push(p);
    }
    this.wavFolders = idx;
    return idx;
  }

  /** Any .wav in `folder` whose name matches the given sound phase by keyword —
   *  used when the WAV isn't named after its model (hero-named missile sounds). */
  private scanFolderWavs(folder: string, kind: string): string[] {
    const files = this.wavIndex().get(folder.toLowerCase());
    if (!files) return [];
    const want =
      kind === "impact"
        ? /(hit|death|impact|target)/i
        : kind === "launch"
          ? /(launch|attack|throw|birth|ranged)/i
          : /./; // cast: any wav in the effect folder
    const matched = files.filter((f) => want.test(f.split("\\").pop() ?? ""));
    return matched.length ? matched : kind === "launch" || kind === "impact" ? [] : files;
  }

  /** Play a named interface sound from UISounds.slk (button click, place building,
   *  rally point, error, …) as a fire-and-forget one-shot. */
  playUi(name: string): void {
    this.playPool(this.resolve("ui", name), "ui");
  }

  /** A UISounds row's sound, drawn from a different set of VARIANTS than the row lists — its
   *  volume, pitch and flags, `paths` instead of its FileNames. For the clicks the engine names
   *  itself and no table row carries (see MapViewerScene's inventory carry). Paths the install
   *  does not ship are dropped; with none left, the row's own file plays. */
  playUiVariants(name: string, paths: readonly string[]): void {
    const clip = this.resolve("ui", name);
    const have = paths.filter((p) => this.vfs.exists(p));
    this.playPool(clip && have.length ? { ...clip, paths: have } : clip, "ui");
  }

  /** Play a sound an ability names in its `Effectsound` field, by its AbilitySounds.slk
   *  label (`PowerupSound` → Abilities\Spells\Items\AIam\Tomes.wav, `ReceiveGold`,
   *  `ReceiveLumber`). A LABEL, not a path: the row carries the WAV name, its folder and
   *  the 3D metadata, so unlike a folder-scanned effect WAV this one needs no synthesized
   *  distances. Positional — a rune popped across the map should sound like it. Routed to
   *  the uncapped "spell" channel for the same reason cast sounds are (issue #23): the
   *  shared impact pool sits at its cap through a fight and would silently drop it. */
  playAbilitySound(label: string, at?: SoundPos): boolean {
    const clip = label ? this.resolve("ability", label) : null;
    if (!clip) return false; // no such label in AbilitySounds.slk — the caller may try elsewhere
    this.playPool(clip, "spell", at);
    return true;
  }

  /** The WAV behind an AbilitySounds label, for a caller that wants to LOOP it rather than
   *  fire it once — an effect object's `Effectsoundlooped` (`XUdd` → "DeathAndDecayLoop" →
   *  Abilities\Spells\Undead\DeathandDecay\DeathAndDecayLoop1.wav). Returns the path so the
   *  caller can drive it through setPathLoop keyed on the FIELD, which is what makes two
   *  Blizzards on the ground at once share one howl instead of stacking two. */
  abilityLoopPath(label: string): string {
    const row = label ? this.resolve("ability", label) : null;
    const path = row?.paths[0] ?? "";
    if (row && path) this.loopRows.set(path, row); // how far it carries, for setPathLoop
    return path;
  }

  /** Play the sound an MDX SND event object names, by its 4-char code — the same
   *  AnimLookups → AnimSounds chain resolveModelSounds walks, but fired by a caller that
   *  is driving the animation ITSELF rather than letting the model's category decide. The
   *  glue menus are that caller: the panel chrome's whooshes are SND events sitting on the
   *  first frame of each screen's Birth/Death clip (TopRightPanel-Expansion.mdx fires
   *  SNDXARPD at frame 2500, where "MainMenu Birth" begins → "RightGlueScreenPopDown" →
   *  Sound\Interface\RightGlueScreenPopDown.wav), and we play those clips ourselves. */
  playAnimEvent(code: string): void {
    const label = this.animLabel(code);
    if (label) this.playPool(this.resolve("anim", label), "ui");
  }

  /** AnimLookups.slk: a 4-char SND event code ("KRIF", "ARPD") → its SoundLabel. */
  private animLabel(code: string): string | null {
    const lookups = this.tables.get("animlookups") ?? null;
    const actual = lookups?.index.get(code.toLowerCase()) ?? code;
    const row = lookups?.data.getRow(actual) as { string(k: string): string | undefined } | undefined;
    return row?.string("SoundLabel") ?? null;
  }

  /** Play a named ambience sound from AmbienceSounds.slk. Blizzard.j's InitDNCSounds
   *  uses two of these: "RoosterSound" at dawn, "WolfSound" at dusk. Not positional
   *  (the rows carry no WANT3D flag) — the whole map hears them. */
  playAmbience(name: string): void {
    this.playPool(this.resolve("ambience", name), "ui", undefined, VG_AMBIENT);
  }

  /** Start/stop a named looping sound from UISounds.slk (e.g. building construction).
   *  Idempotent. */
  setLoop(name: string, on: boolean): void {
    this.namedLoop(name, on, "ui", VG_UI);
  }

  /** Start/stop a named looping sound from AmbienceSounds.slk. The rows that carry the
   *  LOOPING flag are the sustained beds: a waterfall, a brazier — and the glue screen's
   *  own wind ("ExpansionGlueScreenWind" → Sound\Ambient\War3XMainGlueScreen.wav), which
   *  is the bed under the main menu. An AMBIENTSOUNDS volume-group sound, not a UI one. */
  setAmbienceLoop(name: string, on: boolean): void {
    this.namedLoop(name, on, "ambience", VG_AMBIENT);
  }

  private namedLoop(name: string, on: boolean, tag: string, group?: number): void {
    if (!on) {
      this.pendingLoops.delete(name);
      const src = this.loops.get(name);
      if (!src) return;
      this.loops.delete(name);
      try { src.stop(); } catch { /* not started yet / already stopped */ }
      return;
    }
    if (this.loops.has(name)) return;
    const clip = this.resolve(tag, name);
    if (!clip || !clip.paths.length) return;
    if (!this.audible()) {
      // The browser's autoplay gate hasn't opened yet. A one-shot would simply be missed,
      // but a LOOP is a standing request — the menu's wind is meant to be there from the
      // moment the menu is. Remember it and start it when the context comes up, exactly as
      // startPendingMusic does for a playlist cued before the first gesture.
      this.pendingLoops.set(name, { tag, group });
      return;
    }
    this.pendingLoops.delete(name);
    this.startNamedLoop(name, clip, group);
  }

  /** Cue a resolved loop on a context that is known to be running. Deliberately does NOT
   *  call unlock(): unlock() is what drains the pending list, so a loop that asked for the
   *  unlock would be re-entered from inside its own call and recurse until the stack blew. */
  private startNamedLoop(name: string, clip: Clip, group?: number): void {
    const placeholder = {} as AudioBufferSourceNode;
    this.loops.set(name, placeholder); // reserve synchronously so we don't double-start
    const path = clip.paths[(Math.random() * clip.paths.length) | 0];
    void this.buffer(path).then((buf) => {
      if (!buf || !this.ctx || !this.master || this.loops.get(name) !== placeholder) return;
      const src = this.source(buf, clip);
      src.loop = true;
      src.connect(this.gain(clip.gain, group)).connect(this.master);
      this.loops.set(name, src);
      src.start();
    });
  }

  private startPendingLoops(): void {
    if (this.ctx?.state !== "running") return;
    for (const [name, { tag, group }] of [...this.pendingLoops]) {
      this.pendingLoops.delete(name);
      if (this.loops.has(name)) continue;
      const clip = this.resolve(tag, name);
      if (clip?.paths.length) this.startNamedLoop(name, clip, group);
    }
  }

  /** The AbilitySounds row each looping WAV was named by (abilityLoopPath). */
  private readonly loopRows = new Map<string, Clip>();
  /** Where every path loop asked for is — playing or queued — and how loud it is when heard. */
  private readonly loopSpots = new Map<string, { at?: SoundPos; gain: number; hushed: boolean }>();

  /** How far a bed carries: its row's own DistanceCutoff. */
  private loopReach(path: string): number {
    return this.loopRows.get(path)?.cutoff || LOOP_CUTOFF;
  }

  private loopHeard(key: string, path: string): boolean {
    const at = this.loopSpots.get(key)?.at;
    return !at || !this.listener || this.distanceTo(at) <= this.loopReach(path);
  }

  /** A bed past its row's DistanceCutoff is not heard at all, like any one-shot (playPool) — but a
   *  bed goes on for seconds while the camera and its source move, so it is asked again whenever
   *  either does, and let down or brought up over LOOP_FADE_S. One that nobody can hear also gives
   *  the file up to a field waiting for it that CAN be heard: there is one copy of a howl, and it
   *  belongs beside the listener. */
  private reachLoops(): void {
    for (const [path, owner] of [...this.loopOwner]) {
      let key = owner;
      if (!this.loopHeard(owner, path)) {
        const queue = this.loopQueue.get(path);
        const i = queue?.findIndex((w) => this.loopHeard(w.key, path)) ?? -1;
        if (i >= 0) {
          key = queue![i].key;
          queue![i] = { key: owner, ...this.loopSpots.get(owner)! };
          this.handLoop(path, owner, key);
        }
      }
      const spot = this.loopSpots.get(key);
      const level = this.loopGains.get(key);
      const hushed = !this.loopHeard(key, path);
      if (!spot || !level || !this.ctx || spot.hushed === hushed) continue;
      spot.hushed = hushed;
      const now = this.ctx.currentTime;
      level.gain.cancelScheduledValues?.(now);
      level.gain.setValueAtTime(level.gain.value, now);
      level.gain.linearRampToValueAtTime(hushed ? 0 : spot.gain * this.groupScale(VG_SPELLS), now + LOOP_FADE_S);
    }
  }

  /** The playing copy of `path` changes hands: the same source, heard from `to`'s spot. */
  private handLoop(path: string, from: string, to: string): void {
    const move = <V>(m: Map<string, V>): void => {
      const v = m.get(from);
      m.delete(from);
      if (v !== undefined) m.set(to, v);
    };
    move(this.loops);
    move(this.loopGains);
    move(this.loopPanners);
    this.loopOwner.set(path, to);
    const spot = this.loopSpots.get(to);
    if (spot) spot.hushed = this.loopSpots.get(from)?.hushed ?? false;
    if (spot?.at) this.placeLoop(to, spot.at);
  }

  /** Carry a playing path loop to a new spot — for a bed whose source WALKS (the Tornado's).
   *  A no-op for one still decoding or never placed in the world. */
  movePathLoop(key: string, at: SoundPos): void {
    const spot = this.loopSpots.get(key);
    if (spot) spot.at = at;
    this.placeLoop(key, at);
    if (spot) this.reachLoops();
  }

  private placeLoop(key: string, at: SoundPos): void {
    const p = this.loopPanners.get(key);
    if (!p) return;
    const z = at.z ?? 0;
    if (p.positionX) {
      p.positionX.value = at.x;
      p.positionY.value = at.y;
      p.positionZ.value = z;
    } else p.setPosition?.(at.x, at.y, z);
  }
  /** The panner each positioned path loop plays through, by its key (movePathLoop). */
  private readonly loopPanners = new Map<string, PannerNode>();
  /** …and its gain, so a bed that ends can be faded (LOOP_FADE_S). */
  private readonly loopGains = new Map<string, GainNode>();

  /** Start/stop a looping WAV given straight by PATH, positioned in the world — the
   *  sustained bed under a channelled spell (Blizzard's BlizzardLoop1.wav). Distinct
   *  from `setLoop`, which resolves a named row out of UISounds.slk. How far it carries is its
   *  AbilitySounds row's business (`reachLoops`), and it is a SPELL to the volume groups: played
   *  outside them it ignored the Sound slider, and at half volume drowned everything else.
   *  Idempotent, and keyed per caster.
   *
   *  The never-stack rule reaches a sustained bed too, and it is where WC3 states it
   *  outright: the looping construction/movement rows of AmbienceSounds.slk are exactly
   *  the ones flagged NODUPLICATES (see pickVariant). So two Blizzards cast at once are
   *  two fields but ONE howl — the second caster queues behind the first instead of
   *  laying an identical loop over it, and inherits the bed if its own field outlives
   *  the owner's. */
  setPathLoop(key: string, path: string, on: boolean, at?: SoundPos, gain = 0.6): void {
    if (on) {
      if (this.loops.has(key) || this.loopFile.get(key) === path) return;
      if (!path || !this.vfs.exists(path)) return;
      this.loopSpots.set(key, { at, gain, hushed: false });
      const owner = this.loopOwner.get(path);
      if (owner !== undefined && owner !== key) {
        const queue = this.loopQueue.get(path) ?? this.loopQueue.set(path, []).get(path)!;
        queue.push({ key, at, gain });
        this.loopFile.set(key, path);
        this.reachLoops(); // the one playing may be out of earshot, and this one not
        return;
      }
      if (!this.audible()) return;
      const placeholder = {} as AudioBufferSourceNode;
      this.loops.set(key, placeholder); // reserve synchronously so we don't double-start
      this.loopOwner.set(path, key);
      this.loopFile.set(key, path);
      const row = this.loopRows.get(path);
      const clip: Clip = { paths: [path], gain, pitch: 1, pitchVar: 0, threeD: true, refDist: row?.refDist || LOOP_MIN_DISTANCE, maxDist: row?.maxDist || LOOP_MAX_DISTANCE, cutoff: this.loopReach(path) };
      void this.buffer(path).then((buf) => {
        // Bail if the loop was stopped (or restarted) while the WAV was decoding —
        // otherwise a Blizzard cancelled mid-load leaves its wind howling forever.
        if (!buf || !this.ctx || !this.master || this.loops.get((key = this.loopOwner.get(path) ?? key)) !== placeholder) return;
        const src = this.source(buf, clip);
        src.loop = true;
        const spot = this.loopSpots.get(key);
        at = spot?.at ?? at;
        const level = this.gain(clip.gain, VG_SPELLS);
        if (spot && !this.loopHeard(key, path)) {
          spot.hushed = true;
          level.gain.value = 0;
        }
        this.loopGains.set(key, level);
        const g = src.connect(level);
        if (at && this.listener) {
          const p = this.panner(clip, at);
          this.loopPanners.set(key, p);
          g.connect(p).connect(this.master);
        } else g.connect(this.master);
        this.loops.set(key, src);
        src.start();
      });
    } else {
      // `path` is empty on the stop call (the caller only kept the key), so the file this
      // key was playing — or waiting for — is looked up rather than passed in.
      const file = this.loopFile.get(key);
      this.loopFile.delete(key);
      this.loopPanners.delete(key);
      this.loopSpots.delete(key);
      const src = this.loops.get(key);
      const level = this.loopGains.get(key);
      this.loopGains.delete(key);
      if (src) {
        this.loops.delete(key);
        // A bed is cut wherever in its file it happens to be, so it is let DOWN rather than
        // stopped dead: a fire's crackle ending mid-sample is a click (LOOP_FADE_S).
        let end = 0;
        if (level && this.ctx) {
          const now = this.ctx.currentTime;
          end = now + LOOP_FADE_S;
          level.gain.setValueAtTime(level.gain.value, now);
          level.gain.linearRampToValueAtTime(0, end);
        }
        try { src.stop(end); } catch { /* not started yet / already stopped */ }
      }
      if (!file) return;
      const queue = this.loopQueue.get(file);
      if (this.loopOwner.get(file) !== key) {
        // A field that ended while still queued behind another caster's bed.
        const i = queue?.findIndex((w) => w.key === key) ?? -1;
        if (i >= 0) queue!.splice(i, 1);
        return;
      }
      this.loopOwner.delete(file);
      // The next to have it: one that can be heard, if there is one.
      const next = queue?.splice(Math.max(0, queue.findIndex((w) => this.loopHeard(w.key, file))), 1)[0];
      if (next) {
        this.loopFile.delete(next.key); // it's no longer waiting — let the start path run
        this.setPathLoop(next.key, file, true, this.loopSpots.get(next.key)?.at ?? next.at, next.gain); // the bed carries on at their spot
      }
    }
  }

  // ===== The trigger script's sounds + music (7.20) ==================================
  // Everything above is the ENGINE's own audio (a unit's voice, a weapon clang, a spell).
  // What follows is the MAP SCRIPT's: the `sound` handle family and the music interface.
  //
  // The crucial difference is that a JASS `sound` is a **configured playback object**, not
  // a fire-and-forget clip. A map builds each one once, in InitSounds():
  //
  //     set gg_snd_N03Tyrande01 = CreateSound("Sound\Dialogue\…\N03Tyrande01.mp3", …)
  //     call SetSoundParamsFromLabel(gg_snd_N03Tyrande01, "N03Tyrande01")
  //     call SetSoundDuration(gg_snd_N03Tyrande01, 14158)
  //
  // …and then Starts / Stops / repositions **that same handle** for the rest of the game.
  // So these methods are keyed by the handle's id, where the pools above are anonymous.

  /** Resolve a sound LABEL to its row's playback parameters, searching every SoundInfo
   *  table (one label namespace spans them — see LABEL_TABLES). This is what
   *  `SetSoundParamsFromLabel` copies onto a handle and what `CreateSoundFromLabel`
   *  builds one from.
   *
   *  Note what it does NOT do: it never changes the handle's FILE. `CreateSound` was
   *  given an exact path, and a label's row usually lists several variants — a map that
   *  says CreateSound("…\DeathKnightPissed6.wav") + SetSoundParamsFromLabel("HeroDeathKnight
   *  Pissed") wants *that* line with the sound-set's volume/3D metadata, not a random one
   *  of the six. Only CreateSoundFromLabel (which is given no file) takes `files` from here. */
  labelParams(label: string): SoundLabelParams | null {
    if (!label) return null;
    for (const tag of LABEL_TABLES) {
      const clip = this.resolve(tag, label);
      if (!clip) continue;
      return {
        files: clip.paths,
        volume: clip.volume127 ?? 127,
        pitch: clip.pitch,
        pitchVar: clip.pitchVar,
        channel: clip.channel ?? 0,
        threeD: clip.threeD,
        minDist: clip.refDist,
        maxDist: clip.maxDist,
        cutoff: clip.cutoff,
      };
    }
    return null;
  }

  /** StartSound — play (or restart) the sound handle `id` with the spec the script has
   *  configured on it. A 3D sound past its DistanceCutoff isn't played at all, exactly as
   *  in the engine-side pools. Returns whether playback was actually committed (the file
   *  resolved and the context is live) — the caller reports that as GetSoundIsPlaying. */
  /** `onStart` fires the instant the clip's first sample is scheduled — NOT when this
   *  returns. Reading a several-second campaign mp3 out of the archive and decoding it is
   *  the gap between the two, and a cinematic that paces itself off `TriggerWaitForSound`
   *  needs the later moment (see SoundObj.pending). */
  /**
   * The file a script's sound actually names IN THIS INSTALL, or null.
   *
   * A map saved by a 1.32+ editor writes the stock sounds it picks from the Sound Editor as
   * Reforged stores them: forward slashes and `.flac` — `CreateSound("Sound/Interface/Warning.flac",
   * …)`, where a 1.30 editor wrote `"Sound\\Interface\\Warning.wav"` for the same row. The classic
   * install ships that sound as the `.wav` (or, for music and dialogue, the `.mp3`), so the name is
   * tried as written, then with the game's own separators, then as its classic twin. Without this
   * every such sound was silently dropped: Test of Balance v1.24 names twenty that way, the boss
   * day's warning bell (`gg_snd_Warning`) and "Quest Completed" among them. A file the MAP imports
   * is found on the first try and is never renamed.
   */
  private scriptSoundPath(file: string): string | null {
    if (!file) return null;
    if (this.vfs.exists(file)) return file;
    const native = file.replace(/\//g, "\\");
    if (native !== file && this.vfs.exists(native)) return native;
    if (/\.flac$/i.test(native)) {
      for (const ext of [".wav", ".mp3"]) {
        const twin = native.replace(/\.flac$/i, ext);
        if (this.vfs.exists(twin)) return twin;
      }
    }
    return null;
  }

  /**
   * THE RULES THREAD's board (docs/rules-thread.md): nobody hears it, but the script goes on
   * asking it which of its sounds are still playing, so it keeps the time of each. `now` is the
   * game's clock, in seconds.
   */
  deafen(now: () => number): void {
    this.deaf = { now, until: new Map(), lengths: new Map() };
  }
  private deaf: { now: () => number; until: Map<number, { from: number; file: string; seconds: number }>; lengths: Map<string, number> } | null = null;
  /** A file's length, read in the background; 0 until it is known. */
  private deafLength(file: string): number {
    const { lengths } = this.deaf!;
    const known = lengths.get(file);
    if (known === undefined) {
      lengths.set(file, 0);
      // A file that says nothing of its length is over at once rather than never.
      void this.vfs.read(file).then((b) => lengths.set(file, soundLength(b) || 0.01), () => lengths.set(file, 0.01));
    }
    return known ?? 0;
  }
  private deafPlaying(id: number): boolean {
    const s = this.deaf!.until.get(id);
    if (!s) return false;
    const seconds = s.seconds || this.deafLength(s.file);
    if (seconds > 0 && this.deaf!.now() >= s.from + seconds) this.deaf!.until.delete(id);
    return this.deaf!.until.has(id);
  }

  playScript(id: number, s: ScriptSoundSpec, onStart?: () => void): boolean {
    this.stopScript(id, false); // StartSound on a live handle restarts it
    const file = this.scriptSoundPath(s.file);
    if (!file) return false;
    if (this.deaf) {
      const seconds = s.looping ? Infinity : (s.duration ?? 0) / (s.pitch > 0 ? s.pitch : 1);
      this.deaf.until.set(id, { from: this.deaf.now(), file, seconds });
      if (!seconds) this.deafLength(file);
      onStart?.();
      return true;
    }
    if (file !== s.file) s = { ...s, file };
    if (!this.audible()) return false;
    const positional = s.is3D && !!s.at && !!this.listener;
    if (positional && s.cutoff > 0 && this.distanceTo(s.at!) > s.cutoff) return false;
    // Reserve the slot synchronously: the WAV decodes async, and a script that calls
    // StartSound then StopSound in the same tick (or asks GetSoundIsPlaying) must see it.
    const token: ScriptVoice = { src: null, gain: null, panner: null };
    this.scripts.set(id, token);
    void this.buffer(s.file).then((buf) => {
      if (!buf || !this.ctx || !this.master || this.scripts.get(id) !== token) return;
      const clip: Clip = {
        paths: [s.file],
        gain: Math.max(0, Math.min(1, s.volume / 127)),
        pitch: s.pitch > 0 ? s.pitch : 1,
        pitchVar: 0, // a script sets an exact pitch; the SLK's RANDOMPITCH jitter is the engine's
        threeD: s.is3D,
        refDist: s.minDist,
        maxDist: s.maxDist,
        cutoff: s.cutoff,
      };
      const src = this.source(buf, clip);
      src.loop = s.looping;
      const gain = this.gain(clip.gain);
      const out: AudioNode = src.connect(gain);
      if (positional) {
        const panner = this.panner(clip, s.at!);
        applyCone(panner, s);
        out.connect(panner).connect(this.scriptBus ?? this.master);
        token.panner = panner;
      } else {
        out.connect(this.scriptBus ?? this.master);
      }
      token.src = src;
      token.gain = gain;
      src.onended = () => {
        if (this.scripts.get(id) === token) this.scripts.delete(id);
      };
      src.start();
      onStart?.();
    });
    return true;
  }

  /** StopSound(snd, killWhenDone, fadeOut). WC3's fade rates (CreateSound's fadeInRate /
   *  fadeOutRate — 10 in every World-Editor-emitted sound, 12700 in blizzard.j's PlaySound)
   *  are in units no file we have documents, so rather than invent a rate→seconds curve we
   *  ramp over a short fixed FADE_SECONDS and say so. Everything else here is exact. */
  stopScript(id: number, fadeOut: boolean): void {
    this.deaf?.until.delete(id);
    const v = this.scripts.get(id);
    if (!v) return;
    this.scripts.delete(id);
    const src = v.src;
    if (!src) return; // still decoding — dropping the token above is what cancels it
    if (fadeOut && v.gain && this.ctx) {
      const now = this.ctx.currentTime;
      v.gain.gain.setValueAtTime(v.gain.gain.value, now);
      v.gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
      try { src.stop(now + FADE_SECONDS); } catch { /* already stopped */ }
    } else {
      try { src.stop(); } catch { /* not started yet / already stopped */ }
    }
  }

  /** GetSoundIsPlaying. True from the moment StartSound commits (through the decode) until
   *  the clip ends or is stopped. */
  isScriptPlaying(id: number): boolean {
    return this.deaf ? this.deafPlaying(id) : this.scripts.has(id);
  }

  /** Re-place a playing 3D sound — SetSoundPosition on a live handle, and the per-frame
   *  update for one AttachSoundToUnit'd to a unit that is walking. */
  moveScript(id: number, at: SoundPos): void {
    const p = this.scripts.get(id)?.panner;
    if (!p) return;
    const z = at.z ?? 0;
    if (p.positionX) {
      p.positionX.value = at.x;
      p.positionY.value = at.y;
      p.positionZ.value = z;
    } else {
      p.setPosition?.(at.x, at.y, z);
    }
  }

  // --- music (SetMapMusic / PlayMusic / PlayThematicMusic) ---------------------------

  /** SetMapMusic(musicName, random, index) — and it starts playing: every one of the 165
   *  bundled maps calls it in main() and only one ever calls PlayMusic, yet every melee
   *  game has music. `musicName` is usually not a file but a PLAYLIST KEY resolved through
   *  UI\war3skins.txt against the local player's race — `SetMapMusic("Music", true, 0)`
   *  gives an Orc player the orc list and a Human player the human one. */
  setMapMusic(musicName: string, random: boolean, index: number): void {
    const list = this.musicPaths(musicName);
    if (!list.length) return;
    this.musicList = list;
    this.musicRandom = random;
    this.musicIndex = random ? Math.floor(Math.random() * list.length) : Math.max(0, Math.min(list.length - 1, index));
    this.musicPaused = false;
    this.startMusicTrack();
  }

  /** ClearMapMusic — the list is dropped; whatever is playing plays out. */
  clearMapMusic(): void {
    this.musicList = [];
  }

  /** PlayMusic / PlayMusicEx — play one track now (a file, or a playlist key: the engine
   *  accepts either, and PlayMusic on a list plays the list). */
  playMusic(musicName: string, fromMs = 0, _fadeInMs = 0): void {
    const list = this.musicPaths(musicName);
    if (!list.length) return;
    this.musicList = list;
    this.musicIndex = 0;
    this.musicPaused = false;
    this.startMusicTrack(fromMs / 1000);
  }

  /**
   * StopMusic — stop the SONG. Not the playlist.
   *
   * The map's list survives it: only `ClearMapMusic` drops that, and Blizzard's own scenario
   * maps are written knowing so. Every one of them that wants the music GONE says both —
   * Azure Tower Defense's round triggers and Skibi's Castle TD's setup are `StopMusicBJ(false)`
   * then `ClearMapMusicBJ()`, and Azeroth Grand Prix calls `ClearMapMusic()` + `StopMusic(true)`
   * before cueing its race music. The two that say only StopMusic are the ones that went
   * silent here for the whole match: Extreme Candy War stops it for its Halloween intro sting,
   * WarChasers the moment a hero is rescued, and neither ever calls ResumeMusic.
   *
   * So the list picks up again with its NEXT song once the stopped one would have ended — the
   * song's slot runs out rather than the song being skipped, which leaves a victory sting or
   * an intro that the stop was made for in the clear. That timing is ours: nothing in the
   * install states it. A ResumeMusic, a new SetMapMusic/PlayMusic, a thematic or the end of
   * the match all take the channel first, and the wait simply finds it taken.
   */
  stopMusic(fadeOut: boolean): void {
    const stopped = this.music;
    this.musicPaused = true;
    this.fadeOutTrack(this.music, fadeOut);
    this.music = null;
    this.musicGen++; // a track still decoding must not start up after a StopMusic
    this.musicCueing = false;
    this.scheduleMusicReturn(stopped);
  }

  /** Bring the playlist back when the stopped song's time is up (see stopMusic). A song that
   *  never got going — still decoding, or held behind the loading screen — has its whole
   *  length still to run. */
  private scheduleMusicReturn(stopped: Track | null): void {
    if (this.musicReturn !== null) clearTimeout(this.musicReturn);
    this.musicReturn = null;
    const list = this.musicList;
    const path = list[this.musicIndex];
    if (!path) return;
    const gen = this.musicGen;
    const elapsed = stopped && this.ctx ? this.ctx.currentTime - stopped.startedAt : 0;
    void this.buffer(path).then((buf) => {
      if (gen !== this.musicGen || list !== this.musicList || !this.musicPaused) return;
      const left = Math.max(0, (buf?.duration ?? 0) - elapsed);
      this.musicReturn = setTimeout(() => {
        this.musicReturn = null;
        // Somebody else has had the channel since — or cleared the list, or resumed it.
        if (gen !== this.musicGen || list !== this.musicList || !this.musicPaused) return;
        this.musicPaused = false;
        this.musicIndex = this.musicRandom ? Math.floor(Math.random() * list.length) : (this.musicIndex + 1) % list.length;
        this.startMusicTrack();
      }, left * 1000);
    });
  }

  /** ResumeMusic — pick the list back up where StopMusic left it. */
  resumeMusic(): void {
    if (!this.musicPaused || !this.musicList.length) return;
    this.musicPaused = false;
    this.startMusicTrack();
  }

  /** SetMusicVolume(0–127). Applied live — the music bus holds its own gain node. */
  setMusicVolume(volume127: number): void {
    this.musicVolume = Math.max(0, Math.min(1, volume127 / 127));
    this.applyMusicGain();
  }

  /** PlayThematicMusic — a one-off track that PRE-EMPTS the map music (a cinematic's
   *  theme). EndThematicMusic brings the map music back. */
  playThematicMusic(file: string, fromMs = 0): void {
    const paths = this.musicPaths(file);
    if (!paths.length) return;
    // …and behind a loading screen it is REMEMBERED rather than dropped: a chapter's opening
    // theme is cued from an init that runs while the screen is still up, and unlike the map's
    // playlist a thematic leaves nothing behind for `startPending` to find (setLoadingGate).
    if (this.loadingGate) {
      this.pendingThematic = { file, fromMs };
      return;
    }
    this.fadeOutTrack(this.thematic, true); // only one thematic track at a time
    this.thematic = null;
    // A thematic pre-empts the map music, but it is the SAME one channel — so it claims it
    // the same way, and a map-music track still decoding towards it is dropped rather than
    // allowed to start up underneath.
    const gen = this.claimMusicChannel();
    this.musicCueing = false;
    this.thematicGen = gen;
    void this.startTrack(paths[0], fromMs / 1000).then((t) => {
      if (this.thematicGen === gen) this.thematicGen = -1;
      if (gen !== this.musicGen) {
        if (t) try { t.src.stop(); } catch { /* not started */ }
        return;
      }
      this.thematic = t;
      if (!t) {
        // It would not play. The map music it was holding off has its channel back.
        if (!this.musicPaused) this.startMusicTrack();
      } else {
        t.src.onended = () => {
          if (this.thematic === t) {
            this.thematic = null;
            if (!this.musicPaused) this.startMusicTrack(); // the map music returns on its own
          }
        };
      }
    });
  }

  /** Whether a theme holds the channel now, or is on its way to (cued, decoding). */
  thematicActive(): boolean {
    return !!this.thematic || !!this.pendingThematic || this.thematicCueing();
  }

  /** A theme has claimed the channel and its file is still being decoded. */
  private thematicCueing(): boolean {
    return this.thematicGen >= 0 && this.thematicGen === this.musicGen;
  }

  /** StopMusic has the playlist off the air (it comes back by itself — see stopMusic). */
  musicStopped(): boolean {
    return this.musicPaused;
  }

  endThematicMusic(): void {
    this.pendingThematic = null; // one cued behind the loading screen is ended before it starts
    const cueing = this.thematicCueing();
    if (!this.thematic && !cueing) return;
    if (cueing) this.musicGen++; // …and one still decoding must not start up after it was ended
    this.fadeOutTrack(this.thematic, true);
    this.thematic = null;
    if (!this.musicPaused) this.startMusicTrack();
  }

  /** Resolve a music name to real, existing files. A name with a path separator (or an
   *  audio extension) is a literal file; anything else is a war3skins.txt playlist key,
   *  looked up with the engine's version suffix (`Music` → `Music_V1` in TFT) in the
   *  local player's race section, falling back to `[Default]`. */
  private musicPaths(name: string): string[] {
    if (!name) return [];
    let candidates: string[];
    if (/[\\/]/.test(name) || /\.(mp3|wav)$/i.test(name)) {
      candidates = [name];
    } else {
      const skins = this.loadSkins();
      const list = skinValue(skins, this.musicSkin, name + skinVersionSuffix()) ?? skinValue(skins, this.musicSkin, name) ?? "";
      candidates = list.split(";");
      // A Reign of Chaos playlist whose songs this install never downloaded (1.30.4 streams the
      // mp3s, and a store can hold the expansion's and not the original's) plays the expansion
      // list rather than nothing (docs/editions.md).
      const tft = skinValue(skins, this.musicSkin, name + "_V1");
      if (tft && !candidates.some((p) => p.trim() && this.vfs.exists(p.trim().replace(/\//g, "\\")))) {
        candidates = tft.split(";");
      }
    }
    return candidates.map((p) => p.trim().replace(/\//g, "\\")).filter((p) => p && this.vfs.exists(p));
  }

  private loadSkins(): Map<string, Map<string, string>> {
    if (!this.skins) {
      const bytes = this.vfs.rawBytes(WAR3SKINS);
      this.skins = bytes ? parseWar3Skins(decodeGameText(bytes)) : new Map();
    }
    return this.skins;
  }

  /** Cue the current playlist entry; when it ends, advance to the next (WC3's map music
   *  plays the list through, looping — `random` reshuffles instead of stepping). */
  private startMusicTrack(offsetSec = 0): void {
    const path = this.musicList[this.musicIndex];
    // A theme holds the channel from the moment it is CUED, not from when its mp3 has decoded: a
    // chapter's intro says `PlayThematicMusic(…)` and `SetMapMusic("music", …)` in one breath, and
    // the playlist is to wait for the theme's end rather than take the channel from under it.
    if (!path || this.thematic || this.thematicCueing()) return;
    // Behind a loading screen the list is cued and LEFT cued — nothing here is touched, so
    // `startPendingMusic` finds exactly the state it looks for and starts the track when the
    // screen comes down (setLoadingGate). The map cues its music from `main()`, which is why
    // this is the gate's most important stop.
    if (this.loadingGate) return;
    const gen = this.claimMusicChannel(); // …before the decode, not after it (see musicGen)
    this.musicCueing = true; // the track decodes async — don't let the gate retry double-start it
    void this.startTrack(path, offsetSec).then((t) => {
      // Someone else asked for the channel while this mp3 was decoding: they own it now, and
      // this track must never be heard. (Without this it would src.start() into the mix and
      // nothing would hold its node to stop it again.)
      if (gen !== this.musicGen) {
        if (t) try { t.src.stop(); } catch { /* not started */ }
        return;
      }
      this.musicCueing = false;
      if (!t || this.musicPaused || this.thematic) {
        if (t) try { t.src.stop(); } catch { /* not started */ }
        return;
      }
      this.music = t;
      t.src.onended = () => {
        if (this.music !== t) return; // superseded — the new track owns the bus
        this.music = null;
        this.musicIndex = this.musicRandom
          ? Math.floor(Math.random() * this.musicList.length)
          : (this.musicIndex + 1) % Math.max(1, this.musicList.length);
        if (!this.musicPaused) this.startMusicTrack();
      };
    });
  }

  /** Take ownership of the one music channel: silence whatever holds it and invalidate any
   *  track still decoding towards it. Returns the caller's generation token — the caller is
   *  the owner only for as long as `musicGen` still equals it. */
  private claimMusicChannel(): number {
    this.fadeOutTrack(this.music, false);
    this.music = null;
    return ++this.musicGen;
  }

  /** Decode + start one music track on the music bus. Resolves to null if the context
   *  isn't running yet (autoplay gate) or the file won't decode. */
  private async startTrack(path: string, offsetSec: number): Promise<Track | null> {
    this.unlock();
    if (!this.ctx || !this.master || this.ctx.state !== "running") return null;
    const buf = await this.buffer(path);
    if (!buf || !this.ctx || !this.master) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const gain = this.ctx.createGain();
    gain.gain.value = this.musicGain();
    src.connect(gain).connect(this.master);
    src.start(0, Math.max(0, offsetSec));
    return { src, gain, startedAt: this.ctx.currentTime - Math.max(0, offsetSec) };
  }

  private fadeOutTrack(t: Track | null, fade: boolean): void {
    if (!t) return;
    t.src.onended = null; // the list must not advance off a track WE stopped
    if (fade && this.ctx) {
      const now = this.ctx.currentTime;
      t.gain.gain.setValueAtTime(t.gain.gain.value, now);
      t.gain.gain.linearRampToValueAtTime(0, now + MUSIC_FADE_SECONDS);
      try { t.src.stop(now + MUSIC_FADE_SECONDS); } catch { /* already stopped */ }
    } else {
      try { t.src.stop(); } catch { /* already stopped */ }
    }
  }

  private musicGain(): number {
    return this.musicVolume * (this.groups[VG_MUSIC] ?? 1) * this.userMusic;
  }

  private applyMusicGain(): void {
    const v = this.musicGain();
    if (this.music) this.music.gain.gain.value = v;
    if (this.thematic) this.thematic.gain.gain.value = v;
  }

  /** GetSoundFileDuration(file) in ms. Decoding is async and the native is not, so this
   *  answers from the decoded-buffer cache and kicks off a decode when it misses (0 until
   *  then). In practice maps don't need it: the World Editor bakes the real length into
   *  the script as `SetSoundDuration(snd, 14158)`, which is what GetSoundDuration reads. */
  fileDurationMs(path: string): number {
    const cached = this.decoded.get(path);
    if (cached !== undefined) return Math.round(cached * 1000);
    if (this.deaf) return this.vfs.exists(path) ? Math.round(this.deafLength(path) * 1000) : 0;
    if (this.vfs.exists(path)) void this.buffer(path);
    return 0;
  }

  /** @returns true once a new line is committed to `source` (loads/plays async); false
   *  if the request was dropped (source still talking, unready context, cap, no clip). */
  private playVoice(label: string, category: SoundCategory, source?: string | number): boolean {
    if (!VOICE_CATEGORIES.has(category)) return false;
    // A specific source gets one voice at a time; a source-less line gets a unique
    // key so it always overlaps rather than clashing on a shared channel.
    const key = source != null ? `s:${source}` : `anon:${this.voiceSeq++}`;
    if (this.voices.has(key)) return false; // this source is still talking — don't stack or cut it
    const clip = this.resolve("ack", label + category);
    if (!clip || !clip.paths.length) return false;
    if (!this.audible()) return false;
    if (this.voices.size >= MAX_VOICES) return false; // bound a pathological overlap burst
    // Never stack the same clip (pickVariant): a line still in the air isn't said a second
    // time even by a DIFFERENT unit — two Footmen answering with the same WAV on the same
    // frame is the doubling the rule exists to stop. A sound-set ships several variants, so
    // the second unit normally just takes another one; only when they're all up is it
    // dropped. Voices play 2D, so every copy ties on audibility — and unlike the one-shot
    // pools they REFUSE that tie (no `retrigger`) however UnitAckSounds is flagged: a source
    // is already barred from re-triggering its own line by the `voices` key above, so the
    // only tie left is one unit's line against another's, and cutting a half-spoken line to
    // start the same one over is worse than letting the second unit stay quiet.
    const choice = this.pickVariant(clip, null);
    if (!choice) return false;
    const path = choice.path;
    choice.taken?.kill();
    const placeholder = {} as AudioBufferSourceNode; // reserve the key synchronously
    this.voices.set(key, placeholder);
    const release = () => {
      if (this.playing.get(path) === active) this.playing.delete(path);
    };
    const active: ActiveFile = {
      clip,
      at: null,
      kill: () => {
        const cur = this.voices.get(key);
        if (cur) {
          this.voices.delete(key); // === placeholder: still decoding, and this cancels it
          if (cur !== placeholder) try { cur.stop(); } catch { /* already ended */ }
        }
        release();
      },
    };
    this.playing.set(path, active);
    void this.buffer(path).then((buf) => {
      if (!buf || !this.ctx || !this.master || this.voices.get(key) !== placeholder) {
        if (this.voices.get(key) === placeholder) this.voices.delete(key);
        release();
        return;
      }
      const src = this.source(buf, clip);
      src.connect(this.gain(clip.gain, VG_UNITSOUNDS)).connect(this.master);
      this.voices.set(key, src);
      src.onended = () => {
        if (this.voices.get(key) === src) this.voices.delete(key);
        release();
      };
      src.start();
      this.onVoiceStart?.(label, buf.duration);
    });
    return true; // key reserved for this source — the line is committed (loads async)
  }

  /** Play a clip on an overlapping one-shot pool. deaths/impacts are budgeted per SOUND
   *  CHANNEL — the clip's own `Channel` column, so a unit's fire sound (AnimSounds, 11)
   *  and the clang it lands (UnitCombatSounds, 5) never compete for one budget; a full
   *  channel preempts or refuses as the row's flags say (CHANNEL_VOICES). ui and spell
   *  aren't budgeted at all — a player-initiated cast sound must never lose its slot to
   *  the weapon-clang cap mid-fight (issue #23). A WANT3D clip with a world position
   *  pans + attenuates around the listener regardless of kind. */
  private playPool(clip: Clip | null, kind: "death" | "impact" | "ui" | "spell", at?: SoundPos, group = POOL_GROUP[kind]): void {
    if (!clip || !clip.paths.length) return;
    if (!this.audible()) return;
    // A WORLD sound with no place in the world is not played: flat, it came through at full volume
    // from the far side of the map. (The menus have no listener, and a "ui" sound is the screen's.)
    if (clip.threeD && !at && this.listener && kind !== "ui") return;
    const positional = clip.threeD && !!at && !!this.listener;
    // WC3 DistanceCutoff: a positional sound past its cutoff isn't played at all —
    // drop it before reserving a pool slot so far-off battles don't starve the cap.
    if (positional && clip.cutoff > 0 && this.distanceTo(at!) > clip.cutoff) return;
    const where = positional ? at! : null;
    // Never stack the same clip: take a variant nobody is playing, or win one off the
    // least audible copy of it — and if we're the quiet one, stay silent (see pickVariant).
    // Whether an equally audible copy is CUT for us or refuses us is the row's own call:
    // a one-shot the data does not flag NODUPLICATES retriggers (see pickVariant).
    const choice = this.pickVariant(clip, where, !clip.noDup);
    if (!choice) return;
    const path = choice.path;
    // Concurrency is budgeted per SOUND CHANNEL (see CHANNEL_VOICES). Reserve the slot
    // synchronously — the buffer loads async, so an AoE burst would otherwise slip the cap.
    let voices: PoolVoice[] | null = null;
    if (kind === "impact" || kind === "death") {
      const channel = clip.channel ?? 0;
      voices = this.channelVoices.get(channel) ?? this.channelVoices.set(channel, []).get(channel)!;
      // No preempt flag (UnitCombatSounds) — a full channel refuses the sound. Checked
      // BEFORE anything is cut, so a refusal here never costs a copy we were going to
      // take over: the channel is full either way and we'd have silenced one for nothing.
      if (voices.length >= CHANNEL_VOICES && !clip.preempt) return;
    }
    choice.taken?.kill(); // the copy this one wins the file off (null if the variant was free)
    const voice: PoolVoice = { src: null, dead: false };
    if (voices && voices.length >= CHANNEL_VOICES) {
      const victim = voices.shift(); // …CHANNELFULLPREEMPT: steal the channel's longest-running voice
      if (victim) {
        victim.dead = true;
        try {
          victim.src?.stop();
        } catch {
          /* already ended */
        }
      }
    }
    voices?.push(voice);
    const release = () => {
      if (voices) {
        const i = voices.indexOf(voice); // -1 once preempted: already shifted off
        if (i >= 0) voices.splice(i, 1);
      }
      // Identity-checked: a nearer copy may already own the file (it killed us and put
      // ITSELF in the map), and our late onended must not evict the live one.
      if (this.playing.get(path) === active) this.playing.delete(path);
    };
    const active: ActiveFile = {
      clip,
      at: where,
      kill: () => {
        voice.dead = true;
        try {
          voice.src?.stop();
        } catch {
          /* not started yet / already ended */
        }
        release();
      },
    };
    this.playing.set(path, active);
    void this.buffer(path).then((buf) => {
      // `voice.dead`: preempted while its buffer was still decoding — don't start it.
      if (!buf || !this.ctx || !this.master || voice.dead) {
        release();
        return;
      }
      const src = this.source(buf, clip);
      voice.src = src;
      const g = src.connect(this.gain(clip.gain, group));
      if (positional) g.connect(this.panner(clip, at!)).connect(this.master);
      else g.connect(this.master);
      src.onended = release;
      src.start();
    });
  }

  /** Distance from the listener to a world point (0 if no listener frame yet). */
  private distanceTo(at: SoundPos): number {
    const f = this.listener;
    if (!f) return 0;
    return Math.hypot(at.x - f.px, at.y - f.py, (at.z ?? 0) - f.pz);
  }

  /** How loudly a copy of a clip lands at the listener RIGHT NOW, 0..1: its own gain
   *  times the same linear MinDistance→MaxDistance falloff the PannerNode applies, and
   *  0 once past the row's DistanceCutoff — out there WC3 doesn't play the sound at all,
   *  so a copy that far away is, to this client, not playing. A 2D clip (no WANT3D, or
   *  no listener frame yet) is always at full audibility. */
  private audibility(clip: Clip, at: SoundPos | null): number {
    if (!at || !clip.threeD || !this.listener) return clip.gain;
    const d = this.distanceTo(at);
    if (clip.cutoff > 0 && d > clip.cutoff) return 0;
    const ref = Math.max(1, clip.refDist);
    const max = Math.max(ref + 1, clip.maxDist || ref + 1);
    return clip.gain * (1 - Math.max(0, Math.min(d, max) - ref) / (max - ref));
  }

  /** The never-stack rule (issue #84): a given WAV is only ever in the air ONCE per
   *  client — two sources landing the same clip at the same instant phase against each
   *  other into a doubled, metallic smear instead of one clean sound.
   *
   *  WC3 spells the policy out itself on the rows where this bites hardest: every
   *  unit-movement and building-construction row of AmbienceSounds.slk (89 of them)
   *  carries `NODUPLICATES,SCALEPRIORITY` — one copy only, and *which* source owns it is
   *  decided by DISTANCE. (UISounds.slk says the same thing in plain English on
   *  GlueScreenClick: "Use NODUPLICATES flag to prevent douple playing of this sound by
   *  cancel buttons.") So the rule here is that pair, applied to every one-shot:
   *
   *    1. Prefer a variant nobody is playing. A weapon clang ships 3–4 WAVs precisely so
   *       a melee can sound like a melee; two units landing blows should take different
   *       ones rather than one of them falling silent.
   *    2. Only when every variant is up, challenge the LEAST AUDIBLE copy. Audibility is
   *       recomputed at the moment of the challenge, not remembered from when the copy
   *       started — the camera moves, so a clang that began in earshot may be well out of
   *       it by now. An out-of-earshot copy scores 0 and therefore never blocks a sound
   *       the player can actually hear; a nearer source takes the file off it, a further
   *       one is refused (it would have been the quieter of the two anyway).
   *
   *    3. An exact TIE is the row's own call, through `retrigger` — and it is the one case
   *       the caller does not get to decide, because the flag that decides it is in the data:
   *       NODUPLICATES. A row that carries it wants ONE copy and refuses the rest (69 UISounds
   *       rows do, and GlueScreenClick says in its comment column that it is there to stop
   *       "douple playing … by cancel buttons" — one EVENT firing twice). A row that does not
   *       is a sound per event, so an equal challenge WINS: the new copy cuts the old one,
   *       which is a retrigger and still leaves exactly one copy in the air. PlaceBuildingDefault
   *       and InterfaceClick carry Flags=0, and in the game they sound for every click.
   *
   *  An exact tie means the same clip at the same audibility, which in practice means a source
   *  repeating ITSELF — and refusing that used to mute a unit outright. A clip with ONE variant
   *  whose owner attacks faster than the WAV is long could never be heard twice: the Warden's
   *  `WardenAttack` is a single 1.358 s file and her Base Attack Time (`cool1` 2.05, divided by
   *  1 + AgiAttackSpeedBonus × agi) is 1.46 s at level 1 and 1.35 s by level 5, so she fell
   *  silent as she levelled. Every other melee hero ships two attack WAVs and never tied.
   *  The data never asked for that: AnimSounds flags NODUPLICATES on exactly TWO of its rows
   *  (Cannibalize, Heal), UnitCombatSounds on none of its 59, and WardenAttack carries
   *  RANDOMPITCH instead — WC3's own answer to two copies of one WAV, which is why they do not
   *  comb-filter. Cutting rather than refusing keeps the never-stack invariant either way.
   *
   *  @returns the path to play plus the copy to cut for it, or null to refuse outright. */
  private pickVariant(clip: Clip, at: SoundPos | null, retrigger = false): { path: string; taken: ActiveFile | null } | null {
    const free = clip.paths.filter((p) => !this.playing.has(p));
    if (free.length) return { path: free[(Math.random() * free.length) | 0], taken: null };
    let path = clip.paths[0];
    let taken = this.playing.get(path)!;
    let quietest = this.audibility(taken.clip, taken.at);
    for (const p of clip.paths) {
      const live = this.playing.get(p)!;
      const a = this.audibility(live.clip, live.at);
      if (a < quietest) {
        quietest = a;
        taken = live;
        path = p;
      }
    }
    const mine = this.audibility(clip, at);
    return mine > quietest || (retrigger && mine >= quietest) ? { path, taken } : null;
  }

  /** Build a positional node for a WANT3D clip: equalpower stereo pan (WC3 isn't
   *  HRTF) with a linear MinDistance→MaxDistance falloff, placed at the source. */
  private panner(clip: Clip, at: SoundPos): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = "equalpower";
    p.distanceModel = "linear"; // full within MinDistance, silent by MaxDistance
    p.refDistance = Math.max(1, clip.refDist);
    p.maxDistance = Math.max(p.refDistance + 1, clip.maxDist || p.refDistance + 1);
    p.rolloffFactor = 1;
    const z = at.z ?? 0;
    if (p.positionX) {
      p.positionX.value = at.x;
      p.positionY.value = at.y;
      p.positionZ.value = z;
    } else {
      p.setPosition?.(at.x, at.y, z);
    }
    return p;
  }

  private source(buf: AudioBuffer, clip: Clip): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = buf;
    if (clip.pitchVar) src.playbackRate.value = clip.pitch + (Math.random() * 2 - 1) * clip.pitchVar;
    else if (clip.pitch !== 1) src.playbackRate.value = clip.pitch;
    return src;
  }

  /** A gain node at `value`, scaled by its `volumegroup` (VolumeGroupSetVolume). The
   *  scale is applied at START, so a group change affects sounds cued after it — fine
   *  for the one-shot pools (they're a second long); the music bus holds a live gain. */
  private gain(value: number, group?: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.value = value * (group === undefined ? 1 : this.groupScale(group));
    return g;
  }

  /** A volume group's level: what the script set times what the player set. */
  private groupScale(group: number): number {
    return (this.groups[group] ?? 1) * (this.userGroups[group] ?? 1);
  }

  /** The spell beds in the air follow a volume changed while they play (a one-shot is over before
   *  it matters; a Siphon Mana goes on for as long as the channel). */
  private levelLoops(): void {
    if (!this.ctx) return;
    for (const [key, level] of this.loopGains) {
      const spot = this.loopSpots.get(key);
      if (!spot || spot.hushed) continue;
      level.gain.cancelScheduledValues?.(this.ctx.currentTime);
      level.gain.setValueAtTime(spot.gain * this.groupScale(VG_SPELLS), this.ctx.currentTime);
    }
  }

  /** VolumeGroupSetVolume(vgroup, scale) — 0–1, per SOUND_VOLUMEGROUP_* index. */
  setVolumeGroup(group: number, scale: number): void {
    if (group < 0 || group >= VOLUME_GROUPS) return;
    this.groups[group] = Math.max(0, Math.min(1, scale));
    if (group === VG_MUSIC) this.applyMusicGain();
    if (group === VG_SPELLS) this.levelLoops();
  }

  /** The player's Options → Sound volumes, as GAINS (0–1, already through the slider's
   *  taper — `sliderGain` in data/options.ts). Separate from the script's groups above. */
  setUserVolumes(groups: Partial<Record<number, number>>, music: number, script: number): void {
    for (const [k, v] of Object.entries(groups)) {
      const g = Number(k);
      if (g >= 0 && g < VOLUME_GROUPS && v !== undefined) this.userGroups[g] = Math.max(0, Math.min(1, v));
    }
    this.userMusic = Math.max(0, Math.min(1, music));
    this.userScript = Math.max(0, Math.min(1, script));
    if (this.scriptBus) this.scriptBus.gain.value = this.userScript;
    this.applyMusicGain();
    this.levelLoops();
  }

  /** The mix the SCRIPT set (SetMusicVolume, VolumeGroupSetVolume), for a saved game. */
  scriptMix(): { music: number; groups: number[] } {
    return { music: this.musicVolume, groups: [...this.groups] };
  }

  restoreScriptMix(mix: { music: number; groups: number[] }): void {
    this.musicVolume = mix.music;
    for (let g = 0; g < VOLUME_GROUPS; g++) this.groups[g] = mix.groups[g] ?? 1;
    this.applyMusicGain();
    this.levelLoops();
  }

  /** VolumeGroupReset — back to full on every group. */
  resetVolumeGroups(): void {
    this.groups.fill(1);
    this.applyMusicGain();
    this.levelLoops();
  }

  /** The match is over: silence everything it started.
   *
   *  The SoundBoard is the PAGE's audio, not the match's — it is built once the archives are
   *  mounted and shared by the menus and every game after (main.ts), so nothing here disposes
   *  it. What it drops is the match's own layers, none of which stop by themselves: the
   *  sustained beds (`setAmbienceLoop`'s waterfalls and braziers, `setPathLoop`'s channelled
   *  spell howls), the voice lines and pooled one-shots still in the air, the trigger script's
   *  live `StartSound` handles, and the music the map cued with SetMapMusic.
   *
   *  `musicSkin` goes back to its default with them — it is the local player's RACE, which
   *  means nothing outside the match, and left standing it would hand the next match's
   *  playlist lookup the last game's race until its own main() happened to overwrite it.
   *
   *  The map's own MIX goes too: its `VolumeGroupSetVolume` / `SetMusicVolume` are kept apart
   *  from the player's Sound options (`setUserVolumes`), so nothing but this puts them back — a
   *  map that turned its music down left the menu, and the next match, as quiet. */
  endMatch(): void {
    // Every sustained loop, named or by-path, plus the ones still queued behind a decode.
    for (const src of this.loops.values()) {
      try { src.stop(); } catch { /* not started yet / already stopped */ }
    }
    this.loops.clear();
    this.pendingLoops.clear();
    this.loopOwner.clear();
    this.loopQueue.clear();
    this.loopFile.clear();
    this.loopSpots.clear();
    this.loopGains.clear();
    this.loopPanners.clear();
    // One-shots: `playing` holds every WAV in the air (the never-stack rule keeps it exact),
    // and each entry's kill() also unhooks it from `voices`/`channelVoices`. Copy first —
    // kill() calls release(), which edits the map we'd be iterating.
    for (const active of [...this.playing.values()]) active.kill();
    this.playing.clear();
    this.voices.clear();
    this.channelVoices.clear();
    for (const id of [...this.scripts.keys()]) this.stopScript(id, false);
    // The music channel. No fade: the menu's own theme starts on the way out and the two
    // must not overlap. `musicList` goes with it so a later ResumeMusic finds nothing.
    this.stopMusic(false);
    this.musicList = [];
    this.fadeOutTrack(this.thematic, false);
    this.thematic = null;
    this.pendingThematic = null;
    this.restoreScriptMix({ music: 1, groups: [] });
    this.musicSkin = "Default";
    this.listener = null; // no camera any more; a 3D sound has nothing to be panned against
  }

  /** Resolve a table row → clip metadata, memoized. Row lookup is case-insensitive. */
  private resolve(tag: string, key: string): Clip | null {
    const memo = `${tag}|${key.toLowerCase()}`;
    const hit = this.clips.get(memo);
    if (hit !== undefined) return hit;
    const table = this.tables.get(tag) ?? null;
    const actual = table?.index.get(key.toLowerCase()) ?? key;
    const row = table?.data.getRow(actual) as { string(k: string): string | undefined } | undefined;
    let clip: Clip | null = null;
    if (row) {
      const dir = row.string("directorybase") ?? "";
      const files = (row.string("filenames") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (files.length) {
        const vol = parseFloat(row.string("volume") ?? "127");
        const pitch = parseFloat(row.string("pitch") ?? "1");
        const flags = row.string("flags") ?? "";
        const pv = /RANDOMPITCH/i.test(flags) ? parseFloat(row.string("pitchvariance") ?? "0") : 0;
        // Positional-audio metadata (UnitCombatSounds/AnimSounds carry WANT3D + the
        // MinDistance/MaxDistance/DistanceCutoff triple; UISounds are Flags=0 → 2D).
        const num = (k: string) => {
          const n = parseFloat(row.string(k) ?? "0");
          return Number.isFinite(n) ? n : 0;
        };
        clip = {
          // Join with exactly one separator. The tables are NOT consistent about it:
          // AnimSounds carries a trailing backslash on DirectoryBase
          // ("Abilities\Spells\Items\AIam\") while AbilitySounds does not
          // ("Abilities\Spells\Items\AIam"), so plain concatenation silently yields
          // "…\AIamTomes.wav" for every AbilitySounds row — a path that resolves to
          // nothing. Only bit once something played those labels (a rune's Effectsound
          // is its ONLY sound source, so the whole table was mute).
          paths: files.map((f) => (dir ? dir.replace(/[\\/]+$/, "") + "\\" + f : f).replace(/\//g, "\\")),
          gain: Number.isFinite(vol) ? Math.max(0, Math.min(1, vol / 127)) : 1,
          volume127: Number.isFinite(vol) ? vol : 127,
          pitch: Number.isFinite(pitch) && pitch > 0 ? pitch : 1,
          pitchVar: Number.isFinite(pv) ? pv : 0,
          channel: num("channel"),
          threeD: /WANT3D/i.test(flags),
          refDist: num("mindistance"),
          maxDist: num("maxdistance"),
          cutoff: num("distancecutoff"),
          noDup: /NODUPLICATES/i.test(flags),
          preempt: /CHANNELFULLPREEMPT/i.test(flags), // also matches …PREEMPTOLDEST
        };
      }
    }
    this.clips.set(memo, clip);
    return clip;
  }

  /** Decode (and cache) a WAV file's AudioBuffer. The cache is an LRU under a decoded-byte
   *  budget (AUDIO_BUFFER_BUDGET): a hit moves the path to the newest end, and insertion at
   *  the size limit sheds the oldest entries — see decode()/trimBuffers(). */
  private buffer(path: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(path);
    if (p) {
      this.touchBuffer(path);
      return p;
    }
    p = this.decode(path);
    this.buffers.set(path, p);
    return p;
  }

  /** Promote a cached path to the newest end of the LRU. Map.set on an existing key does NOT
   *  change its iteration position, so the promote is a delete then re-set. */
  private touchBuffer(path: string): void {
    const p = this.buffers.get(path);
    if (!p) return;
    this.buffers.delete(path);
    this.buffers.set(path, p);
  }

  /** Shed the least-recently-used buffer(s) until the decoded-PCM budget is met. Entries
   *  still being decoded (or that failed) hold no accounted bytes, so they are skipped —
   *  they will be accounted on resolve and shed then if the budget is still over.
   *
   *  `keep` is the path that just resolved and pushed us over: it must never be shed in this
   *  pass. Shedding it would throw the very buffer the caller just asked for straight back
   *  out, and on a long music track that shed cascade wiped the WHOLE cache — everything
   *  older, then the track itself, at which point every sound re-decodes from cold. Keeping
   *  the newest bounds the overshoot to one buffer and lets the next play come from a warm
   *  cache. */
  private trimBuffers(keep?: string): void {
    while (this.buffersBytes > AUDIO_BUFFER_BUDGET && this.buffers.size > (keep ? 1 : 0)) {
      let shed = false;
      for (const [path] of this.buffers) {
        if (path === keep) continue;
        const bytes = this.bufferBytes.get(path);
        if (bytes === undefined) continue;
        this.buffers.delete(path);
        this.bufferBytes.delete(path);
        this.buffersBytes -= bytes;
        shed = true;
        break;
      }
      if (!shed) return; // only unresolved (or kept) entries left — nothing sized to shed
    }
  }

  private async decode(path: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    try {
      const bytes = await this.vfs.read(path);
      // Copy into a standalone ArrayBuffer — decodeAudioData detaches it, and the
      // Uint8Array may be a view onto a larger pooled buffer.
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const buf = await this.ctx.decodeAudioData(ab);
      this.decoded.set(path, buf.duration); // so GetSoundFileDuration can answer synchronously
      if (this.buffers.has(path)) {
        // Account only while still cached. A decode in flight can't be shed (its entry has
        // no bytes yet, and trimBuffers() skips the unsized and keeps the just-resolved), so
        // the check is defensive against future eviction paths — and the duration above is
        // set regardless, so a GetSoundFileDuration answer is never lost.
        this.touchBuffer(path);
        const bytes = buf.length * buf.numberOfChannels * 4; // float32 decode − see AUDIO_BUFFER_BUDGET
        this.bufferBytes.set(path, bytes);
        this.buffersBytes += bytes;
        this.trimBuffers(path); // never shed the one that just landed
      }
      return buf;
    } catch {
      return null;
    }
  }
}
