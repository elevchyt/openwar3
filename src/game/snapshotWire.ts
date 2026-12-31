import type { RallyPoint, SimAbility, SimBuff, HeldItem, HeldAbilityState } from "../sim/world";
import type { ProjectileSnapshot, UnitSnapshot, WeaponSnapshot, WorldSnapshot } from "./snapshot";
import type { AbilityWrite, BuffFx } from "../data/abilities";
import { ArmorType } from "../data/enums";
import { defenseTypeCode, defenseTypeFrom } from "../data/unitFieldCodes";

/**
 * The binary HOT LANE (docs/multiplayer.md Phase G — the wire after the whistle).
 *
 * A `WorldSnapshot`'s bulk is `units` and `projectiles`: one live `UnitSnapshot` is ~1.2 KB
 * of JSON of which ~50 bytes is information — the field NAMES dominate, repeated per unit
 * per payload per recipient, and `JSON.stringify` burns host main-thread CPU re-discovering
 * them at every send. At the 60 Hz cadence the sim already runs, that is what capped the
 * wire at 30 (see `SNAPSHOT_INTERVAL`'s history). So the two hot arrays cross as a
 * fixed-layout binary record instead — positions quantized to i16 world units, facing to
 * u16 of 2π, hp to u32 and mana to f32, every boolean packed into one flags word, every string
 * interned once in a per-payload table — and everything else (stash, research, creepCamps,
 * fx, deaths, corpses, mines, items) stays JSON: tiny, rare, not worth hand-packing.
 *
 * **Transport: base64 inside the existing JSON envelope**, by decision. The relay is
 * JSON-framed end to end (`server/relay.mjs` stringifies, `tools/loopback.mjs` clones via
 * JSON) and must stay dumb; binary WebSocket frames would teach it a second framing for a
 * +33% base64 tax this encoding already beats twentyfold. If the internet deployment ever
 * wants the last third back, that is a relay-framing item, not a codec change.
 *
 * **The codec owns its representation**, so JSON's blind spots stop applying to the hot
 * lane: a buff's `timeLeft` is `Infinity` for an aura, which `JSON.stringify` silently
 * turns to `null` — the old wire shipped that corruption to every client — and an f32
 * carries Infinity natively. (Shop stock still crosses -1-encoded: `snapshotFor` already
 * applied `encodeStockTime` building the payload, and the shelf rides the string table as
 * the small JSON blob it is.)
 *
 * **What quantization costs, stated rather than discovered:** positions round to 1 world
 * unit (the map is ±~15k; a footman covers ~14 u per payload at 20 Hz, and the client's pose
 * buffer, poseInterp.ts, draws between payload poses either way), hp/mana/speed round to integers (the HUD never
 * shows fractions), facing rounds to 1/65536 of a turn. Time-shaped floats (cooldowns,
 * construction clocks, buff durations) cross as f32, which is exact for anything a player
 * can perceive. Deep round-trip fidelity is pinned by `tools/tests/sim-wire-test.cjs`.
 *
 * Polymorphic composites a fixed layout cannot carry — a building's `queue` (a
 * discriminated union), `orderQueue` (present on the recipient's own units only), the shop
 * shelf — ride the string table as JSON: rare, small, and deduped with every other string.
 *
 * **This file imports no renderer and no transport** — same discipline as `snapshot.ts`
 * (whose types it encodes) and `snapshotApply.ts` (which consumes what `decodeSnapshot`
 * rebuilds). The envelope that carries a `WireSnapshot` is `MatchLink`'s business.
 */

/** A `WorldSnapshot` with the two hot arrays packed into `hot` (base64 of the binary
 *  record). Everything else is carried verbatim — the cold lanes were never the problem. */
export type WireSnapshot = Omit<WorldSnapshot, "units" | "projectiles"> & { hot: string };

/** Bumped when the binary layout changes. Carried in the blob so a mismatched decode fails
 *  loudly at the header rather than as garbage fields three units in. The relay's
 *  `PROTOCOL_VERSION` still gates the SESSION; this gates the blob. */
const CODEC_VERSION = 29; // 29: a unit carries what a script says it is targeted as (28: a buff carries whom it gives its holder away to, and how far they see round it, and an item the whole of a cooldown a script gave it (27: a unit carries what its buffs took away, its live weapon slots, its classifications and a script's timed life, an ability its spellbook (26: a rally point carries the flags queued behind it (25: an ability carries the cooldown a script gave its last cast (24: a unit carries `diving` (23: a shop that is not a building carries its shelf (22: a projectile carries its shooter's owner, for its team colour (21: a buff carries how much larger it draws its holder (20: a unit carries its caster training's level and a buff the rank it was laid at (19: a unit carries `hideOnMinimap` (18: a unit carries its own abilities' script field writes, and an item's rows cross as writes (17: a unit carries the script-edited abilities of the items it holds (16: a buff carries its polarity (SimBuff.hostile — the Status tooltip's red title) (15: a building carries `spiked` (Spiked Barricades' art) (14: a unit carries its armour CLASS (Reinforced Burrows, an uprooted Ancient) (13: a projectile carries its fade (12: a unit that is not a building carries its rally point (11: mana is f32, item charges u16, and the second flags byte adds asleep + a script-set name (10: a second flags byte carries uprooted/morphT/portalLeft/immolation, the unit's sight rides beside it, and hp/maxHp are u32 (9: owner/team are SIGNED bytes (the neutrals are -1), and a building carries the gold mine it stands on (8: a buff's art carries the node its holder RIDES and the carrier's loop (7: a projectile carries its `Missilearc` (6: a buff carries the duration it started at (the denominator of an expiry bar) (5: a unit carries its Hex critter skin; 4: a buff's art carries its SIZE variant; 3: a pending build's `paid` flag; 2: buffs carry their `B….` row id)))))

const TWO_PI = Math.PI * 2;

// --- quantizers -------------------------------------------------------------------------
// Exported for the round-trip test, which builds its exact-equality payload on the grid
// these define — that is what makes "decode(encode(snap)) deep-equals snap" a real check
// of the layout rather than a tautology about lossless fields.

/** Positions: i16 world units. */
export const quantPos = (v: number): number => Math.max(-32768, Math.min(32767, Math.round(v)));
/** Facing: u16 of one full turn, decoded back into [0, 2π). */
export const quantFacing = (f: number): number => (((Math.round((f / TWO_PI) * 65536) % 65536) + 65536) % 65536 / 65536) * TWO_PI;
/** hp/mana/speed/range and kin: rounded, clamped to u16. */
export const quantU16 = (v: number): number => Math.max(0, Math.min(65535, Math.round(v)));
/** Hit points: rounded, clamped to u32. */
export const quantU32 = (v: number): number => Math.max(0, Math.min(0xffffffff, Math.round(v)));
/** Bonus damage/stats: rounded, clamped to i16. */
export const quantI16 = (v: number): number => Math.max(-32768, Math.min(32767, Math.round(v)));
/** Time-shaped floats cross as f32. */
export const quantF32 = Math.fround;

// --- base64 -----------------------------------------------------------------------------
// Hand-rolled because the two runtimes disagree: the browser has `btoa` (strings only,
// latin1), Node has `Buffer`, and neither exists in the other. ~30 lines buys "runs
// anywhere the sim compiles", which the headless test harness depends on.

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_REV = new Uint8Array(128);
for (let i = 0; i < B64.length; i++) B64_REV[B64.charCodeAt(i)] = i;

function toBase64(bytes: Uint8Array, len: number): string {
  const parts: string[] = [];
  let out = "";
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    out +=
      B64[b0 >> 2] +
      B64[((b0 & 3) << 4) | (b1 >> 4)] +
      (i + 1 < len ? B64[((b1 & 15) << 2) | (b2 >> 6)] : "=") +
      (i + 2 < len ? B64[b2 & 63] : "=");
    // Chunked so a big payload does not build one ever-growing rope string.
    if (out.length >= 8192) {
      parts.push(out);
      out = "";
    }
  }
  parts.push(out);
  return parts.join("");
}

function fromBase64(s: string): Uint8Array {
  let len = s.length;
  while (len > 0 && s.charCodeAt(len - 1) === 61 /* '=' */) len--;
  const outLen = Math.floor((len * 3) / 4);
  const out = new Uint8Array(outLen);
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    const c0 = B64_REV[s.charCodeAt(i)];
    const c1 = B64_REV[s.charCodeAt(i + 1)];
    const c2 = i + 2 < len ? B64_REV[s.charCodeAt(i + 2)] : 0;
    const c3 = i + 3 < len ? B64_REV[s.charCodeAt(i + 3)] : 0;
    out[o++] = (c0 << 2) | (c1 >> 4);
    if (o < outLen) out[o++] = ((c1 & 15) << 4) | (c2 >> 2);
    if (o < outLen) out[o++] = ((c2 & 3) << 6) | c3;
  }
  return out;
}

// --- the writer -------------------------------------------------------------------------

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * One growable buffer, reused across every encode — the host emits payloads one at a time
 * on one thread, so a module-level scratch is safe and keeps the 60 Hz × recipients hot
 * path allocation-free (the base64 string is the one unavoidable product). Doubles on
 * demand and never shrinks: a late-game teamfight sets the high-water mark once.
 */
class Writer {
  buf = new ArrayBuffer(1 << 17); // 128 KB — a full 12-player late game fits without a grow
  view = new DataView(this.buf);
  bytes = new Uint8Array(this.buf);
  pos = 0;

  /** The per-payload string intern table. Cleared by `reset`, not reallocated. */
  strings: string[] = [];
  private indexOf = new Map<string, number>();

  reset(): void {
    this.pos = 0;
    this.strings.length = 0;
    this.indexOf.clear();
  }

  ensure(extra: number): void {
    if (this.pos + extra <= this.buf.byteLength) return;
    let size = this.buf.byteLength;
    while (size < this.pos + extra) size *= 2;
    const next = new ArrayBuffer(size);
    new Uint8Array(next).set(this.bytes.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next);
    this.bytes = new Uint8Array(next);
  }

  /** Intern a string, returning its table index. 0xffff is reserved as the null sentinel
   *  (never minted: the cap below trips first). */
  intern(s: string): number {
    const hit = this.indexOf.get(s);
    if (hit !== undefined) return hit;
    const idx = this.strings.length;
    if (idx >= 0xffff) throw new Error("snapshotWire: string table overflow");
    this.strings.push(s);
    this.indexOf.set(s, idx);
    return idx;
  }

  u8(v: number): void { this.ensure(1); this.view.setUint8(this.pos, v); this.pos += 1; }
  i8(v: number): void { this.ensure(1); this.view.setInt8(this.pos, v); this.pos += 1; }
  u16(v: number): void { this.ensure(2); this.view.setUint16(this.pos, v, true); this.pos += 2; }
  i16(v: number): void { this.ensure(2); this.view.setInt16(this.pos, v, true); this.pos += 2; }
  u32(v: number): void { this.ensure(4); this.view.setUint32(this.pos, v, true); this.pos += 4; }
  f32(v: number): void { this.ensure(4); this.view.setFloat32(this.pos, v, true); this.pos += 4; }
  f64(v: number): void { this.ensure(8); this.view.setFloat64(this.pos, v, true); this.pos += 8; }

  /** Write the string table where the cursor stands: u16 count, then per string a u16
   *  byte length + UTF-8 bytes. */
  writeStringTable(): void {
    this.u16(this.strings.length);
    for (const s of this.strings) {
      this.ensure(2 + s.length * 3);
      const written = textEncoder.encodeInto(s, this.bytes.subarray(this.pos + 2)).written;
      this.view.setUint16(this.pos, written, true);
      this.pos += 2 + written;
    }
  }
}

/** A script's ability-field writes (AbilityDef.scriptWrites): u16 count, then per write the
 *  field id, a u16 level and its value — f64 for a number, so a real field crosses exactly as
 *  the host wrote it, else an interned string. */
function writeWrites(w: Writer, writes: readonly AbilityWrite[]): void {
  w.u16(writes.length);
  for (const [metaId, level, value] of writes) {
    w.u16(w.intern(metaId));
    w.u16(level);
    if (typeof value === "number") {
      w.u8(0);
      w.f64(value);
    } else {
      w.u8(1);
      w.u16(w.intern(value));
    }
  }
}

const writer = new Writer();

class Reader {
  view: DataView;
  pos = 0;
  strings: string[] = [];
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  u8(): number { const v = this.view.getUint8(this.pos); this.pos += 1; return v; }
  i8(): number { const v = this.view.getInt8(this.pos); this.pos += 1; return v; }
  u16(): number { const v = this.view.getUint16(this.pos, true); this.pos += 2; return v; }
  i16(): number { const v = this.view.getInt16(this.pos, true); this.pos += 2; return v; }
  u32(): number { const v = this.view.getUint32(this.pos, true); this.pos += 4; return v; }
  f32(): number { const v = this.view.getFloat32(this.pos, true); this.pos += 4; return v; }
  f64(): number { const v = this.view.getFloat64(this.pos, true); this.pos += 8; return v; }
  str(): string { return this.strings[this.u16()]; }
  readStringTableAt(offset: number): void {
    const at = this.pos;
    this.pos = offset;
    const count = this.u16();
    for (let i = 0; i < count; i++) {
      const len = this.u16();
      this.strings.push(textDecoder.decode(this.bytes.subarray(this.pos, this.pos + len)));
      this.pos += len;
    }
    this.pos = at;
  }
}

// --- unit layout ------------------------------------------------------------------------
// One u32 of flags per unit: bits 0–19 are the payload's booleans in declaration order,
// bits 20–28 are presence bits for the optional blocks that follow the fixed block.

const F_NEUTRAL_PASSIVE = 1 << 0;
const F_IS_HERO = 1 << 1;
const F_IS_CREEP = 1 << 2;
const F_REMEMBERED = 1 << 3;
const F_FLYING = 1 << 4;
const F_MOVING = 1 << 5;
const F_IN_COMBAT = 1 << 6;
const F_WORKING = 1 << 7;
const F_SWING_BROKEN = 1 << 8;
const F_SWING_SLAM = 1 << 9;
const F_ALT_MODEL = 1 << 10;
const F_IN_MINE = 1 << 11;
const F_INSIDE_BUILD = 1 << 12;
const F_IN_BURROW = 1 << 13;
const F_VANISHED = 1 << 14;
const F_INVISIBLE = 1 << 15;
const F_ETHEREAL = 1 << 16;
const F_INVULNERABLE = 1 << 17;
const F_IS_SUMMON = 1 << 18;
const F_IS_ILLUSION = 1 << 19;
const F_HAS_WEAPON = 1 << 20;
const F_HAS_SWING_WEAPON = 1 << 21;
const F_HAS_WORKER = 1 << 22;
const F_HAS_BUILDING = 1 << 23;
const F_HAS_REPAIR = 1 << 24;
const F_REPAIR_ACTIVE = 1 << 25;
const F_HAS_BUILD_PENDING = 1 << 26;
const F_HAS_ORDER_QUEUE = 1 << 27;
const F_HAS_PENDING_CAST = 1 << 28;
// Presence gates for blocks that are all-zero on the common soldier — a footman pays one
// flag bit instead of 18 bytes of empty hero block. The summon pair and `illusionOf` need
// no bits of their own: `snapshotFor` already masks them to zero unless F_IS_SUMMON /
// F_IS_ILLUSION is set, so those flags ARE the presence.
const F_HAS_HERO = 1 << 29; // level/xp/skillPoints/str/agi/int/bonus* — a creep's level rides too
const F_HAS_GUARD = 1 << 30; // guardX/guardY, creep camp homes
const F_DEVOURED = 1 << 31; // devouredBy

// A weapon is static per-type-and-upgrade CONFIG — nothing in `WeaponSnapshot` ticks (its
// `cooldown` is the period; the swing countdown never crosses the wire) — so an army's
// hundred identical weapons dedupe to ONE string-table entry and a u16 per unit. Cheaper
// than a fixed 22-byte block the moment three units share a weapon, and exact (JSON round-
// trips numbers losslessly, so damage keeps its float where a fixed layout would round it).
// The JSON is kept beside the snapshot object (issue #389): `weaponOf` hands every recipient the
// same object for an unchanged weapon, so it is stringified once rather than per unit per peer.
const writeWeapon = (w: Writer, wp: WeaponSnapshot): void => {
  let json = weaponJson.get(wp);
  if (json === undefined) weaponJson.set(wp, (json = JSON.stringify(wp)));
  w.u16(w.intern(json));
};
const weaponJson = new WeakMap<WeaponSnapshot, string>();
const readWeapon = (r: Reader): WeaponSnapshot => JSON.parse(r.str());

function writeUnit(w: Writer, s: UnitSnapshot): void {
  let flags = 0;
  if (s.neutralPassive) flags |= F_NEUTRAL_PASSIVE;
  if (s.isHero) flags |= F_IS_HERO;
  if (s.isCreep) flags |= F_IS_CREEP;
  if (s.remembered) flags |= F_REMEMBERED;
  if (s.flying) flags |= F_FLYING;
  if (s.moving) flags |= F_MOVING;
  if (s.inCombat) flags |= F_IN_COMBAT;
  if (s.working) flags |= F_WORKING;
  if (s.swingBroken) flags |= F_SWING_BROKEN;
  if (s.swingSlam) flags |= F_SWING_SLAM;
  if (s.altModel) flags |= F_ALT_MODEL;
  if (s.inMine) flags |= F_IN_MINE;
  if (s.insideBuild) flags |= F_INSIDE_BUILD;
  if (s.inBurrow) flags |= F_IN_BURROW;
  if (s.vanished) flags |= F_VANISHED;
  if (s.invisible) flags |= F_INVISIBLE;
  if (s.ethereal) flags |= F_ETHEREAL;
  if (s.invulnerable) flags |= F_INVULNERABLE;
  if (s.isSummon) flags |= F_IS_SUMMON;
  if (s.isIllusion) flags |= F_IS_ILLUSION;
  if (s.weapon) flags |= F_HAS_WEAPON;
  if (s.swingWeapon) flags |= F_HAS_SWING_WEAPON;
  if (s.worker) flags |= F_HAS_WORKER;
  if (s.building) flags |= F_HAS_BUILDING;
  if (s.repair) flags |= F_HAS_REPAIR;
  if (s.repair?.active) flags |= F_REPAIR_ACTIVE;
  if (s.buildPending) flags |= F_HAS_BUILD_PENDING;
  if (s.orderQueue) flags |= F_HAS_ORDER_QUEUE;
  if (s.pendingCastCode !== null) flags |= F_HAS_PENDING_CAST;
  const hasHero =
    s.isHero || s.level !== 0 || s.xp !== 0 || s.skillPoints !== 0 || s.str !== 0 || s.agi !== 0 || s.int !== 0 ||
    s.bonusStr !== 0 || s.bonusAgi !== 0 || s.bonusInt !== 0;
  if (hasHero) flags |= F_HAS_HERO;
  if (s.guardX !== 0 || s.guardY !== 0) flags |= F_HAS_GUARD;
  if (s.devouredBy !== 0) flags |= F_DEVOURED;
  w.u32(flags >>> 0);

  w.u32(s.id);
  // SIGNED: the neutrals are owner -1 and team -1 (rts.ts NEUTRAL_HOSTILE_OWNER / _TEAM), and a
  // u8 turned that into 255 on every client — the creeps arrived as "Player 256", nobody's
  // neutral, and wore the enemy's red under the ally-colour filter. A seat is 0–27 and a team
  // smaller still, so a signed byte holds every value either can take.
  w.i8(s.owner);
  w.i8(s.team);
  w.u16(w.intern(s.typeId));
  w.u16(w.intern(s.race));
  w.u16(w.intern(s.properName));
  w.u16(w.intern(s.order));
  w.i16(quantPos(s.x));
  w.i16(quantPos(s.y));
  w.u16(Math.round((s.facing / TWO_PI) * 65536) & 0xffff);
  w.f32(s.flyHeight);
  w.u16(quantU16(s.speed));
  w.u8(Math.min(255, Math.round(s.radius)));
  // The swing counter's TOP bit carries `swingFollowThrough`, because the flags word above is
  // full, and the bit under it `swingSpell`. The counter only ever has to CHANGE when a swing
  // starts (the renderer compares, it never subtracts), so fourteen bits of it lose nothing.
  w.u16((s.swingSeq & 0x3fff) | (s.swingSpell ? 0x4000 : 0) | (s.swingFollowThrough ? 0x8000 : 0));
  // …and the CHOP counter's top bit carries `hidden` (`ShowUnit`), for the same reason and on the
  // same terms: the counter is only ever compared for a change, never subtracted. The bit under
  // it carries `hideOnMinimap`, and the next `diving`.
  w.u16((s.chopSeq & 0x1fff) | (s.diving ? 0x2000 : 0) | (s.hideOnMinimap ? 0x4000 : 0) | (s.hidden ? 0x8000 : 0));
  w.f32(s.spawning);
  w.f32(s.constructing);
  if (flags & F_DEVOURED) w.u32(s.devouredBy);
  // u32, not u16: a custom map's boss is free to carry more than 65 535 hit points, and a u16
  // clamped its bar to full until it had lost everything above that.
  w.u32(quantU32(s.hp));
  w.u32(quantU32(s.maxHp));
  // MANA as it is, not rounded: a client runs its own cost check before it sends a cast
  // (RtsController.execute), and a whole-number copy let it press a spell it was up to half a
  // point short of — the host, which has the real figure, refused it and nothing happened.
  w.f32(s.mana);
  w.u16(quantU16(s.maxMana));
  w.f32(s.armor);
  w.f32(s.bonusArmor);
  w.i16(quantI16(s.bonusDamage));
  // Upgrade levels: a byte each. Stock upgrades cap at 3, but a custom map's `maxlevel` is
  // free to go higher, so this is not packed into nibbles.
  w.u8(Math.min(255, Math.max(0, s.attackUpgrade)));
  w.u8(Math.min(255, Math.max(0, s.armorUpgrade)));
  w.u8(Math.min(255, Math.max(0, s.casterUpgrade)));
  // The armour CLASS as UnitBalance's defenseTypeInt (0..7, 255 for none the table has): a
  // research (`rart`) or an Ancient uprooting changes it, and the client's panel reads it.
  w.u8(defenseTypeCode(s.armorType) & 0xff);
  if (flags & F_HAS_HERO) {
    w.u8(Math.min(255, Math.max(0, s.level))); // clamped like the upgrade levels above — a custom map's cap is its own
    w.u32(s.xp);
    w.u8(Math.min(255, Math.max(0, s.skillPoints)));
    w.u16(quantU16(s.str));
    w.u16(quantU16(s.agi));
    w.u16(quantU16(s.int));
    w.i16(quantI16(s.bonusStr));
    w.i16(quantI16(s.bonusAgi));
    w.i16(quantI16(s.bonusInt));
  }
  if (flags & F_IS_SUMMON) {
    w.f32(s.summonLeft);
    w.f32(s.summonMax);
    w.u16(w.intern(s.raisedBy));
  }
  // The TIMED-FORM clock rides the flag that already says "this unit is wearing the other half
  // of its model", because only a unit in an alternate form can have one — `altFormLeft` is set
  // in the same line of morphToggle that sets `altModel`. All 32 flag bits are spoken for, so
  // there is no room for a bit of its own, and this needs none: an untimed form (Burrow, a
  // rooted Ancient) simply writes 0. DECISECONDS in a u16 rather than an f32 — the longest form
  // in the game is Metamorphosis' 45 seconds and the only reader is a bar with a one-second
  // label, so a tenth is already finer than anything drawn from it.
  if (flags & F_ALT_MODEL) w.u16(Math.min(65535, Math.max(0, Math.round(s.altFormLeft * 10))));
  if (flags & F_IS_ILLUSION) w.u32(s.illusionOf);
  if (flags & F_HAS_GUARD) {
    w.i16(quantPos(s.guardX));
    w.i16(quantPos(s.guardY));
  }
  // The hold's TOP bit carries `mercenary` and the next one `foodFree`, because the flags word
  // above is full: no hold in the game seats anything like 64 (a Zeppelin's is 8), so six bits
  // lose nothing.
  // …and the third says a WALKING shop's shelf follows the building block (`UnitSnapshot.shelf`),
  // which leaves five bits: 31 seats.
  w.u8(Math.min(0x1f, s.garrisonCap) | (s.mercenary ? 0x80 : 0) | (s.foodFree ? 0x40 : 0) | (s.shelf ? 0x20 : 0));

  if (s.weapon) writeWeapon(w, s.weapon);
  if (s.swingWeapon) writeWeapon(w, s.swingWeapon);

  if (s.worker) {
    w.u8((s.worker.gold ? 1 : 0) | (s.worker.lumber ? 2 : 0));
    w.u8(Math.min(255, Math.round(s.worker.carryGold)));
    w.u8(Math.min(255, Math.round(s.worker.carryLumber)));
    // …and which station it holds in a Haunted Gold Mine's ring. Rides inside the WORKER
    // block because only a worker can ever have one, and `Abgm`'s crew cap is 5.
    w.u8(Math.min(255, s.ringSlot));
  }

  if (s.building) {
    const b = s.building;
    w.u8((b.producesUnits ? 1 : 0) | (b.stock ? 2 : 0) | (b.selfBuilds ? 4 : 0) | (b.mineId ? 8 : 0) | (b.stalled ? 16 : 0) | (b.spiked ? 32 : 0) | (b.rallyNext ? 64 : 0));
    w.f32(b.constructionLeft);
    w.f32(b.buildTimeTotal);
    w.f32(b.rallyX);
    w.f32(b.rallyY);
    w.u16(w.intern(b.rallyKind));
    w.u32(b.rallyTargetId);
    // The production queue is a discriminated union (BuildJob) and the shelf is already the
    // -1-encoded JSON-safe shape — both ride the string table as the small JSON they are.
    w.u16(w.intern(b.queue.length ? JSON.stringify(b.queue) : "[]")); // an idle building's, unstringified
    if (b.stock) w.u16(w.intern(JSON.stringify(b.stock)));
    if (b.mineId) w.u32(b.mineId);
    if (b.rallyNext) w.u16(w.intern(JSON.stringify(b.rallyNext))); // shift-queued flags: rare and small
  }
  if (s.shelf) w.u16(w.intern(JSON.stringify(s.shelf))); // the same small JSON a building's shelf is

  w.u8(s.abilities.length);
  for (const a of s.abilities) {
    w.u16(w.intern(a.id));
    w.u16(w.intern(a.code));
    w.u8(a.level);
    // Bit 0 is autocast; bits 1 and 2 are a script's per-unit disable/hide (SimAbility.
    // disableCount/hideCount), so a remote client greys or drops the same button. Only the
    // STATE crosses — the counter is the authority's. Bit 3: a script's own cooldown follows
    // (SimAbility.scriptCooldown), which the client's card prints.
    const scripted = a.scriptCooldown !== undefined;
    // Bit 4: it lies in a spellbook (SimAbility.book), so it is on that page and off the card.
    w.u8((a.autocastOn ? 1 : 0) | ((a.disableCount ?? 0) > 0 ? 2 : 0) | ((a.hideCount ?? 0) > 0 ? 4 : 0) | (scripted ? 8 : 0) | (a.book ? 16 : 0));
    w.f32(a.cooldownLeft);
    if (scripted) {
      w.f32(a.scriptCooldown!);
      w.f32(a.scriptCooldownRow ?? 0);
    }
    if (a.book) w.u16(w.intern(a.book));
  }

  w.u8(s.buffs.length);
  for (const b of s.buffs) {
    w.u16(w.intern(b.kind));
    w.u16(w.intern(b.group));
    w.u16(w.intern(b.buffId)); // the `B….` row — the Status line's icon/name/tooltip
    w.u16(w.intern(b.art));
    w.u32(b.sourceId);
    w.f32(b.timeLeft); // f32 carries an aura's Infinity, which JSON never could
    w.f32(b.total); // …and the duration that clock started at — see SimBuff.total
    w.f32(b.value);
    w.f32(b.value2);
    w.f32(b.delay);
    w.u8(b.meld ? 1 : 0);
    w.u8((b.nonLethal ? 1 : 0) | (b.hostile ? 2 : 0) | (b.grow ? 4 : 0) | (b.reveals ? 8 : 0) | (b.sight ? 16 : 0)); // …and a NEGATIVE buff (SimBuff.hostile)
    w.u8(Math.min(255, b.level ?? 0)); // the Status tooltip's "Level:" (SimBuff.level); 0 = none
    if (b.grow) w.f32(b.grow); // Bloodlust's growth (SimBuff.grow), only when it has one
    // Whose mark it is and the sight it lends them (SimBuff.reveals/sight): the client opens its own
    // fog, so without these Faerie Fire showed the unit it burned on in ground that stayed dark.
    if (b.reveals) {
      w.i8(b.reveals.owner);
      w.i8(b.reveals.team);
    }
    if (b.sight) w.f32(b.sight);
    w.u8(b.fx.length);
    for (const fx of b.fx) {
      w.u16(w.intern(fx.path));
      // Which SIZE of the model's clips to play (BuffFx.anim) — "" for all but the ensnare
      // family, and interned, so it costs one repeated table entry for the whole payload.
      w.u16(w.intern(fx.anim ?? ""));
      w.u8(fx.attach.length);
      for (const at of fx.attach) w.u16(w.intern(at));
      // A CARRIER's node and bed (BuffFx.carry/loop — Cyclone's funnel). Empty on all the rest.
      w.u8(fx.carry?.length ?? 0);
      for (const c of fx.carry ?? []) w.u16(w.intern(c));
      w.u16(w.intern(fx.loop ?? ""));
    }
  }

  w.u8(s.inventory.length);
  for (const it of s.inventory) {
    w.u8(it ? 1 : 0);
    if (!it) continue;
    w.u32(it.id);
    w.u16(w.intern(it.itemId));
    w.u16(Math.min(65535, Math.max(0, it.charges))); // a map's item may carry more than 255
    w.f32(it.cooldownLeft);
    w.f32(it.cooldownTotal ?? 0); // the whole a script's own clock is swept against
  }
  // …and the carried items a script edited (UnitSnapshot.heldAbilities): almost always none.
  w.u8(s.heldAbilities?.length ?? 0);
  for (const { item, state } of s.heldAbilities ?? []) {
    w.u32(item);
    w.u8((state.list ? 1 : 0) | (state.levels ? 2 : 0) | (state.rows ? 4 : 0));
    if (state.list) {
      w.u8(state.list.length);
      for (const id of state.list) w.u16(w.intern(id));
    }
    if (state.levels) {
      w.u8(state.levels.length);
      for (const [id, level] of state.levels) {
        w.u16(w.intern(id));
        w.u8(level);
      }
    }
    if (state.rows) {
      w.u8(state.rows.length);
      for (const row of state.rows) {
        w.u16(w.intern(row.id));
        writeWrites(w, row.writes);
      }
    }
  }
  // …and the unit's own ability rows a script wrote (UnitSnapshot.abilityWrites).
  w.u8(s.abilityWrites?.length ?? 0);
  for (const { id, writes } of s.abilityWrites ?? []) {
    w.u16(w.intern(id));
    writeWrites(w, writes);
  }

  w.u8(s.garrison.length);
  for (const id of s.garrison) w.u32(id);

  if (s.buildPending) {
    w.u16(w.intern(s.buildPending.defId));
    w.f32(s.buildPending.x);
    w.f32(s.buildPending.y);
    w.u8(s.buildPending.paid ? 1 : 0); // paid → the site's ghost can never be the short one
  }
  if (s.orderQueue) w.u16(w.intern(JSON.stringify(s.orderQueue)));
  if (s.pendingCastCode !== null) w.u16(w.intern(s.pendingCastCode));
  // The critter skin, unconditionally: every one of the 32 flag bits is spoken for (see
  // `altFormLeft` above), and an interned "" is two bytes.
  w.u16(w.intern(s.hexForm));
  // A second, small flags byte for the predicted-then-stuck state (UnitSnapshot.uprooted): the
  // first word is full, and all four are zero on almost every unit, so one byte and nothing
  // else is what a footman pays.
  const ex = (s.uprooted ? 1 : 0) | (s.morphT > 0 ? 2 : 0) | (s.portalLeft > 0 ? 4 : 0) | (s.immolation ? 8 : 0) | (s.sightDay !== undefined ? 16 : 0) | (s.asleep ? 32 : 0) | (s.nameOverride !== undefined ? 64 : 0) | (s.rally ? 128 : 0);
  w.u8(ex);
  // Sight crosses only where the payload carries it — the recipient's own eyes (UnitSnapshot.sightDay).
  if (ex & 16) {
    w.u16(quantU16(s.sightDay ?? 0));
    w.u16(quantU16(s.sightNight ?? 0));
  }
  if (ex & 2) w.f32(s.morphT);
  if (ex & 4) w.f32(s.portalLeft);
  if (ex & 8) w.u16(w.intern(s.immolation));
  if (ex & 64) w.u16(w.intern(s.nameOverride ?? ""));
  if (s.rally) {
    w.f32(s.rally.rallyX);
    w.f32(s.rally.rallyY);
    w.u16(w.intern(s.rally.rallyKind));
    w.u32(s.rally.rallyTargetId);
    w.u16(w.intern(s.rally.rallyNext ? JSON.stringify(s.rally.rallyNext) : ""));
  }
  // A third set of flags (the second is full too): what its buffs took away, what it may be hit
  // by and with, and a script's clock.
  // The clock itself rides the summon block on a summon, and here on anything else.
  w.u16((s.stunned ? 1 : 0) | (s.silenced ? 2 : 0) | (s.hexed ? 4 : 0) | (s.disarmed ? 8 : 0) | (s.timedLifeBuff ? 16 : 0)
    | (s.webbed ? 32 : 0) | (s.magicImmune ? 64 : 0) | (s.locust ? 128 : 0)
    | ((s.weaponsOn & 3) << 8) | (s.mechanical ? 0x400 : 0) | (s.isPeon ? 0x800 : 0) | (s.sapper ? 0x1000 : 0) | (s.ancient ? 0x2000 : 0)
    | (s.classOverrides ? 0x4000 : 0) | (s.targWritten ? 0x8000 : 0));
  if (s.classOverrides) {
    // `UnitAddType` reaches unittypes 9-20 alone: which it has changed, and to what.
    let set = 0;
    for (const [t, on] of Object.entries(s.classOverrides)) set |= (on ? 0x1001 : 1) << (Number(t) - 9);
    w.u32(set);
  }
  if (s.targWritten) w.u16(w.intern(s.targWritten));
  if (s.timedLifeBuff) {
    w.u16(w.intern(s.timedLifeBuff));
    if (!s.isSummon) {
      w.f32(s.summonLeft);
      w.f32(s.summonMax);
    }
  }
}

function readUnit(r: Reader): UnitSnapshot {
  const flags = r.u32();
  const s: UnitSnapshot = {
    id: r.u32(),
    owner: r.i8(),
    team: r.i8(),
    typeId: r.str(),
    race: r.str(),
    properName: "",
    isCreep: (flags & F_IS_CREEP) !== 0,
    neutralPassive: (flags & F_NEUTRAL_PASSIVE) !== 0,
    isHero: (flags & F_IS_HERO) !== 0,
    remembered: (flags & F_REMEMBERED) !== 0,
    x: 0,
    y: 0,
    facing: 0,
    flyHeight: 0,
    speed: 0,
    radius: 0,
    flying: (flags & F_FLYING) !== 0,
    order: "",
    moving: (flags & F_MOVING) !== 0,
    inCombat: (flags & F_IN_COMBAT) !== 0,
    working: (flags & F_WORKING) !== 0,
    ringSlot: 0, // …read below, inside the worker block that is the only thing that has one
    swingSeq: 0,
    chopSeq: 0,
    swingBroken: (flags & F_SWING_BROKEN) !== 0,
    swingFollowThrough: false, // …read below, off the swing counter's top bit
    swingSlam: (flags & F_SWING_SLAM) !== 0,
    swingSpell: false, // …read below, off the swing counter's second bit
    altModel: (flags & F_ALT_MODEL) !== 0,
    altFormLeft: 0,
    spawning: 0,
    constructing: 0,
    repair: flags & F_HAS_REPAIR ? { active: (flags & F_REPAIR_ACTIVE) !== 0 } : null,
    inMine: (flags & F_IN_MINE) !== 0,
    insideBuild: (flags & F_INSIDE_BUILD) !== 0,
    inBurrow: (flags & F_IN_BURROW) !== 0,
    devouredBy: 0,
    vanished: (flags & F_VANISHED) !== 0,
    hidden: false, // …read below, off the chop counter's top bit
    invisible: (flags & F_INVISIBLE) !== 0,
    ethereal: (flags & F_ETHEREAL) !== 0,
    hp: 0,
    maxHp: 0,
    mana: 0,
    maxMana: 0,
    armor: 0,
    bonusArmor: 0,
    bonusDamage: 0,
    invulnerable: (flags & F_INVULNERABLE) !== 0,
    attackUpgrade: 0,
    armorUpgrade: 0,
    casterUpgrade: 0,
    armorType: ArmorType.Unknown,
    weapon: null,
    swingWeapon: null,
    level: 0,
    xp: 0,
    skillPoints: 0,
    str: 0,
    agi: 0,
    int: 0,
    bonusStr: 0,
    bonusAgi: 0,
    bonusInt: 0,
    worker: null,
    building: null,
    abilities: [],
    buffs: [],
    inventory: [],
    garrison: [],
    garrisonCap: 0,
    isSummon: (flags & F_IS_SUMMON) !== 0,
    summonLeft: 0,
    summonMax: 0,
    raisedBy: "",
    timedLifeBuff: "", // …read below with the four after it, off the last flags
    stunned: false,
    silenced: false,
    hexed: false,
    disarmed: false,
    webbed: false,
    magicImmune: false,
    weaponsOn: 0,
    locust: false,
    mechanical: false,
    isPeon: false,
    sapper: false,
    ancient: false,
    isIllusion: (flags & F_IS_ILLUSION) !== 0,
    illusionOf: 0,
    mercenary: false, // …read below, off the hold byte's top bit
    foodFree: false, // …and its next bit
    guardX: 0,
    guardY: 0,
    buildPending: null,
    orderQueue: null,
    pendingCastCode: null,
    hexForm: "",
    uprooted: false, // …read below, off the second flags byte
    morphT: 0,
    portalLeft: 0,
    immolation: "",
    asleep: false,
  };
  // The fixed block, in the writer's exact order. Kept as assignments rather than inlined
  // into the literal above because argument evaluation order is the one thing that must
  // never drift from `writeUnit` — here the sequence is the code you read.
  s.properName = r.str();
  s.order = r.str();
  s.x = r.i16();
  s.y = r.i16();
  s.facing = (r.u16() / 65536) * TWO_PI;
  s.flyHeight = r.f32();
  s.speed = r.u16();
  s.radius = r.u8();
  const swing = r.u16();
  s.swingSeq = swing & 0x3fff;
  s.swingSpell = (swing & 0x4000) !== 0;
  s.swingFollowThrough = (swing & 0x8000) !== 0;
  const chop = r.u16();
  s.chopSeq = chop & 0x1fff;
  if (chop & 0x2000) s.diving = true;
  if (chop & 0x4000) s.hideOnMinimap = true;
  s.hidden = (chop & 0x8000) !== 0;
  s.spawning = r.f32();
  s.constructing = r.f32();
  if (flags & F_DEVOURED) s.devouredBy = r.u32();
  s.hp = r.u32();
  s.maxHp = r.u32();
  s.mana = r.f32();
  s.maxMana = r.u16();
  s.armor = r.f32();
  s.bonusArmor = r.f32();
  s.bonusDamage = r.i16();
  s.attackUpgrade = r.u8();
  s.armorUpgrade = r.u8();
  s.casterUpgrade = r.u8();
  s.armorType = defenseTypeFrom(r.u8()) ?? ArmorType.Unknown;
  if (flags & F_HAS_HERO) {
    s.level = r.u8();
    s.xp = r.u32();
    s.skillPoints = r.u8();
    s.str = r.u16();
    s.agi = r.u16();
    s.int = r.u16();
    s.bonusStr = r.i16();
    s.bonusAgi = r.i16();
    s.bonusInt = r.i16();
  }
  if (flags & F_IS_SUMMON) {
    s.summonLeft = r.f32();
    s.summonMax = r.f32();
    s.raisedBy = r.str();
  }
  if (flags & F_ALT_MODEL) s.altFormLeft = r.u16() / 10;
  if (flags & F_IS_ILLUSION) s.illusionOf = r.u32();
  if (flags & F_HAS_GUARD) {
    s.guardX = r.i16();
    s.guardY = r.i16();
  }
  const hold = r.u8();
  s.garrisonCap = hold & 0x1f;
  s.mercenary = (hold & 0x80) !== 0;
  s.foodFree = (hold & 0x40) !== 0;

  if (flags & F_HAS_WEAPON) s.weapon = readWeapon(r);
  if (flags & F_HAS_SWING_WEAPON) s.swingWeapon = readWeapon(r);

  if (flags & F_HAS_WORKER) {
    const wf = r.u8();
    s.worker = { gold: (wf & 1) !== 0, lumber: (wf & 2) !== 0, carryGold: r.u8(), carryLumber: r.u8() };
    s.ringSlot = r.u8();
  }

  if (flags & F_HAS_BUILDING) {
    const bf = r.u8();
    const constructionLeft = r.f32();
    const buildTimeTotal = r.f32();
    const rallyX = r.f32();
    const rallyY = r.f32();
    const rallyKind = r.str();
    const rallyTargetId = r.u32();
    const queue = JSON.parse(r.str());
    const stock = bf & 2 ? JSON.parse(r.str()) : null;
    const mineId = bf & 8 ? r.u32() : 0;
    s.building = { constructionLeft, buildTimeTotal, queue, producesUnits: (bf & 1) !== 0, selfBuilds: (bf & 4) !== 0, stalled: (bf & 16) !== 0, spiked: (bf & 32) !== 0, rallyX, rallyY, rallyKind, rallyTargetId, stock, mineId };
    if (bf & 64) s.building.rallyNext = JSON.parse(r.str());
  }
  if (hold & 0x20) s.shelf = JSON.parse(r.str());

  const nAbilities = r.u8();
  for (let i = 0; i < nAbilities; i++) {
    const a: SimAbility = { id: r.str(), code: r.str(), level: r.u8(), cooldownLeft: 0, autocastOn: false };
    const flags = r.u8();
    a.autocastOn = (flags & 1) !== 0;
    if (flags & 2) a.disableCount = 1;
    if (flags & 4) a.hideCount = 1;
    a.cooldownLeft = r.f32();
    if (flags & 8) {
      a.scriptCooldown = r.f32();
      a.scriptCooldownRow = r.f32();
    }
    if (flags & 16) a.book = r.str();
    s.abilities.push(a);
  }

  const nBuffs = r.u8();
  for (let i = 0; i < nBuffs; i++) {
    const b = {
      kind: r.str(),
      group: r.str(),
      buffId: r.str(),
      art: r.str(),
      sourceId: r.u32(),
      timeLeft: r.f32(),
      total: r.f32(),
      value: r.f32(),
      value2: r.f32(),
      delay: r.f32(),
    } as unknown as SimBuff;
    const meld = r.u8() !== 0;
    if (meld) b.meld = true; // written only when set — the sim omits the key everywhere else
    const flags = r.u8();
    if (flags & 1) b.nonLethal = true; // …and the same for a poison's non-lethal flag
    if (flags & 2) b.hostile = true; // …and a negative buff's
    const level = r.u8();
    if (level) b.level = level;
    if (flags & 4) b.grow = r.f32();
    if (flags & 8) b.reveals = { owner: r.i8(), team: r.i8() };
    if (flags & 16) b.sight = r.f32();
    b.fx = [];
    const nFx = r.u8();
    for (let j = 0; j < nFx; j++) {
      const path = r.str();
      const anim = r.str();
      const attach: string[] = [];
      const nAt = r.u8();
      for (let k = 0; k < nAt; k++) attach.push(r.str());
      const carry: string[] = [];
      const nCarry = r.u8();
      for (let k = 0; k < nCarry; k++) carry.push(r.str());
      const loop = r.str();
      // …each set only when there is one, so a decoded buff deep-equals the sim's own (the sim
      // leaves `anim` off everywhere but the ensnare family, and `carry`/`loop` off everything
      // but a carrier).
      const f: BuffFx = { path, attach };
      if (anim) f.anim = anim;
      if (nCarry) f.carry = carry;
      if (loop) f.loop = loop;
      b.fx.push(f);
    }
    s.buffs.push(b);
  }

  const nInv = r.u8();
  for (let i = 0; i < nInv; i++) {
    if (r.u8() === 0) {
      s.inventory.push(null);
      continue;
    }
    const it: HeldItem = { id: r.u32(), itemId: r.str(), charges: r.u16(), cooldownLeft: 0 };
    it.cooldownLeft = r.f32();
    const total = r.f32();
    if (total) it.cooldownTotal = total;
    s.inventory.push(it);
  }

  const nHeld = r.u8();
  for (let i = 0; i < nHeld; i++) {
    const item = r.u32();
    const hf = r.u8();
    const state: HeldAbilityState = {};
    if (hf & 1) {
      state.list = [];
      const n = r.u8();
      for (let j = 0; j < n; j++) state.list.push(r.str());
    }
    if (hf & 2) {
      state.levels = [];
      const n = r.u8();
      for (let j = 0; j < n; j++) state.levels.push([r.str(), r.u8()]);
    }
    if (hf & 4) {
      state.rows = [];
      const n = r.u8();
      for (let j = 0; j < n; j++) state.rows.push({ id: r.str(), writes: readWrites(r) });
    }
    (s.heldAbilities ??= []).push({ item, state });
  }
  const nWrites = r.u8();
  for (let i = 0; i < nWrites; i++) (s.abilityWrites ??= []).push({ id: r.str(), writes: readWrites(r) });

  const nGar = r.u8();
  for (let i = 0; i < nGar; i++) s.garrison.push(r.u32());

  if (flags & F_HAS_BUILD_PENDING) s.buildPending = { defId: r.str(), x: r.f32(), y: r.f32(), paid: r.u8() !== 0 };
  if (flags & F_HAS_ORDER_QUEUE) s.orderQueue = JSON.parse(r.str());
  if (flags & F_HAS_PENDING_CAST) s.pendingCastCode = r.str();
  s.hexForm = r.str();
  const ex = r.u8();
  s.uprooted = (ex & 1) !== 0;
  s.asleep = (ex & 32) !== 0;
  if (ex & 16) {
    s.sightDay = r.u16();
    s.sightNight = r.u16();
  }
  if (ex & 2) s.morphT = r.f32();
  if (ex & 4) s.portalLeft = r.f32();
  if (ex & 8) s.immolation = r.str();
  if (ex & 64) s.nameOverride = r.str();
  if (ex & 128) {
    s.rally = { rallyX: r.f32(), rallyY: r.f32(), rallyKind: r.str() as RallyPoint["rallyKind"], rallyTargetId: r.u32() };
    const next = r.str();
    if (next) s.rally.rallyNext = JSON.parse(next);
  }
  const off = r.u16();
  s.stunned = (off & 1) !== 0;
  s.silenced = (off & 2) !== 0;
  s.hexed = (off & 4) !== 0;
  s.disarmed = (off & 8) !== 0;
  s.webbed = (off & 32) !== 0;
  s.magicImmune = (off & 64) !== 0;
  s.locust = (off & 128) !== 0;
  s.weaponsOn = (off >> 8) & 3;
  s.mechanical = (off & 0x400) !== 0;
  s.isPeon = (off & 0x800) !== 0;
  s.sapper = (off & 0x1000) !== 0;
  s.ancient = (off & 0x2000) !== 0;
  if (off & 0x4000) {
    const set = r.u32();
    s.classOverrides = {};
    for (let i = 0; i < 12; i++) if (set & (1 << i)) s.classOverrides[i + 9] = (set & (0x1000 << i)) !== 0;
  }
  if (off & 0x8000) s.targWritten = r.str();
  if (off & 16) {
    s.timedLifeBuff = r.str();
    if (!s.isSummon) {
      s.summonLeft = r.f32();
      s.summonMax = r.f32();
    }
  }

  return s;
}

function writeProjectile(w: Writer, p: ProjectileSnapshot): void {
  w.u32(p.id);
  w.u32(p.targetId);
  w.i16(quantPos(p.x));
  w.i16(quantPos(p.y));
  w.i16(quantPos(p.tx));
  w.i16(quantPos(p.ty));
  w.f32(p.z);
  w.f32(p.startZ);
  w.f32(p.impactZ);
  w.f32(p.startDist);
  w.f32(p.arc);
  w.u16(quantU16(p.fade));
  w.u16(quantU16(p.speed));
  w.u16(w.intern(p.art));
  w.i8(p.owner);
}

function readProjectile(r: Reader): ProjectileSnapshot {
  const p: ProjectileSnapshot = {
    id: r.u32(),
    targetId: r.u32(),
    x: r.i16(),
    y: r.i16(),
    tx: r.i16(),
    ty: r.i16(),
    z: 0,
    startZ: 0,
    impactZ: 0,
    startDist: 0,
    arc: 0,
    fade: 0,
    speed: 0,
    art: "",
    owner: -1,
  };
  p.z = r.f32();
  p.startZ = r.f32();
  p.impactZ = r.f32();
  p.startDist = r.f32();
  p.arc = r.f32();
  p.fade = r.u16();
  p.speed = r.u16();
  p.art = r.str();
  p.owner = r.i8();
  return p;
}

// --- the payload ------------------------------------------------------------------------
// Blob layout: u8 codec version, u32 string-table offset, u16 unit count, u16 projectile
// count, the unit records, the projectile records, then the string table (written last so
// interning can happen while the records are written, read first so `str()` can resolve).

/** Pack the hot lanes of one payload. The cold lanes ride along verbatim. */
export function encodeSnapshot(snap: WorldSnapshot): WireSnapshot {
  const w = writer;
  w.reset();
  w.u8(CODEC_VERSION);
  w.u32(0); // string-table offset, patched below
  w.u16(snap.units.length);
  w.u16(snap.projectiles.length);
  for (const u of snap.units) writeUnit(w, u);
  for (const p of snap.projectiles) writeProjectile(w, p);
  const tableAt = w.pos;
  w.writeStringTable();
  w.view.setUint32(1, tableAt, true);
  const { units: _u, projectiles: _p, ...cold } = snap;
  return { ...cold, hot: toBase64(w.bytes, w.pos) };
}

/** Unpack a wire payload back into the `WorldSnapshot` every consumer already reads —
 *  `snapshotApply` and the pose interpolation never learn the wire changed. */
export function decodeSnapshot(wire: WireSnapshot): WorldSnapshot {
  const r = new Reader(fromBase64(wire.hot));
  const version = r.u8();
  if (version !== CODEC_VERSION) throw new Error(`snapshotWire: codec ${version}, expected ${CODEC_VERSION}`);
  r.readStringTableAt(r.u32());
  const unitCount = r.u16();
  const projCount = r.u16();
  const units: UnitSnapshot[] = [];
  for (let i = 0; i < unitCount; i++) units.push(readUnit(r));
  const projectiles: ProjectileSnapshot[] = [];
  for (let i = 0; i < projCount; i++) projectiles.push(readProjectile(r));
  const { hot: _hot, ...cold } = wire;
  return { ...cold, units, projectiles };
}

function readWrites(r: Reader): AbilityWrite[] {
  const out: AbilityWrite[] = [];
  const n = r.u16();
  for (let i = 0; i < n; i++) {
    const metaId = r.str();
    const level = r.u16();
    out.push([metaId, level, r.u8() === 0 ? r.f64() : r.str()]);
  }
  return out;
}
