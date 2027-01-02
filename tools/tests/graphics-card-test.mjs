// Options → Video → "Graphics Card" (electron/graphicsCard.mjs): what there is to choose on which
// machine, the switches a choice starts Chromium with, and how a card that does not work is undone.
import { cardSwitches, cardsFromInfo, cardsFromSys, startCard } from "../../electron/graphicsCard.mjs";

let failed = 0;
const eq = (name, got, want) => {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  console.log(`  ${pass ? "ok  " : "FAIL"}  ${name}${pass ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  if (!pass) failed++;
};

/** A made-up /sys: each card's device path, maker and whether it drives the screen. */
const sys = (cards, extra = {}) => {
  const files = { ...extra };
  cards.forEach((c) => { files[`${c.path}/vendor`] = c.vendor; files[`${c.path}/boot_vga`] = c.screen ? "1" : "0"; });
  return {
    readdirSync: () => ["renderD128", "card1-eDP-1", ...cards.map((_, i) => `card${i}`)],
    realpathSync: (p) => cards[Number(/card(\d+)/.exec(p)[1])].path,
    readFileSync: (p) => { if (!(p in files)) throw new Error("ENOENT"); return `${files[p]}\n`; },
  };
};
const ROOT = "/sys/devices/pci0000:00";
const nvidia = (screen = false) => ({ path: `${ROOT}/0000:00:01.1/0000:01:00.0`, vendor: "0x10de", screen });
const radeon680 = (screen = true) => ({ path: `${ROOT}/0000:00:08.1/0000:06:00.0`, vendor: "0x1002", screen });
const intel = (screen = true) => ({ path: `${ROOT}/0000:00:02.0`, vendor: "0x8086", screen });
const navi = (screen = false) => ({ path: `${ROOT}/0000:00:01.0/0000:01:00.0/0000:02:00.0/0000:03:00.0`, vendor: "0x1002", screen });
const bridges = { [`${ROOT}/0000:00:08.1/vendor`]: "0x1022", [`${ROOT}/0000:00:01.0/0000:01:00.0/0000:02:00.0/vendor`]: "0x1002" };

console.log("Linux: what there is to choose");
eq("the laptop it was found on, AMD and NVIDIA", cardsFromSys(sys([nvidia(), radeon680()], bridges)), { integrated: "AMD", dedicated: "NVIDIA" });
eq("an Intel laptop with an NVIDIA card", cardsFromSys(sys([intel(), nvidia()])), { integrated: "Intel", dedicated: "NVIDIA" });
eq("an Intel one with a Radeon", cardsFromSys(sys([intel(), navi()], bridges)), { integrated: "Intel", dedicated: "AMD" });
eq("AMD's own two are told apart", cardsFromSys(sys([navi(), radeon680()], bridges)), { integrated: "AMD", dedicated: "AMD" });
eq("one card: nothing", cardsFromSys(sys([radeon680()], bridges)), null);
eq("a desktop whose dedicated card drives the screen: nothing", cardsFromSys(sys([nvidia(true), radeon680(false)], bridges)), null);
eq("no /sys at all: nothing", cardsFromSys({ readdirSync: () => { throw new Error("ENOENT"); } }), null);

console.log("Windows and macOS: the same, off Electron's own list");
const NV = { vendorId: 0x10de, deviceId: 1 }, IN = { vendorId: 0x8086, deviceId: 2 }, AM = { vendorId: 0x1002, deviceId: 3 };
eq("Intel and NVIDIA", cardsFromInfo([IN, NV]), { integrated: "Intel", dedicated: "NVIDIA" });
eq("Intel and AMD: either could be either, so no names", cardsFromInfo([IN, AM]), { integrated: "", dedicated: "" });
eq("one card", cardsFromInfo([NV]), null);
eq("…listed twice is still one", cardsFromInfo([NV, { ...NV }]), null);
eq("…beside Microsoft's software one is too", cardsFromInfo([NV, { vendorId: 0x1414, deviceId: 140 }]), null);
eq("no list", cardsFromInfo(undefined), null);

console.log("the switches");
eq("the system's choice sets none", ["linux", "win32", "darwin"].map((p) => cardSwitches("auto", p).length), [0, 0, 0]);
eq("Windows, dedicated", cardSwitches("dedicated", "win32"), [["force_high_performance_gpu"]]);
eq("macOS, integrated", cardSwitches("integrated", "darwin"), [["force_low_power_gpu"]]);
eq("Linux, dedicated, is Vulkan", cardSwitches("dedicated", "linux").map(([n]) => n), ["use-angle", "enable-features"]);
eq("Linux, integrated, is the ordinary launch", cardSwitches("integrated", "linux"), []);

console.log("a new card is on trial until the menu is up");
eq("nothing chosen", startCard({}), { card: "auto", save: null });
eq("a word nobody knows", startCard({ graphicsCard: "voodoo" }), { card: "auto", save: null });
eq("the first launch on it", startCard({ graphicsCard: "dedicated", graphicsCardTrial: "new" }), { card: "dedicated", save: { graphicsCardTrial: "started" } });
eq("…which never reached the menu is undone", startCard({ graphicsCard: "dedicated", graphicsCardTrial: "started" }).card, "auto");
eq("…and the file says so", startCard({ graphicsCard: "dedicated", graphicsCardTrial: "started" }).save, { graphicsCard: "auto" });
eq("one that did is kept, with no second trial", startCard({ graphicsCard: "dedicated" }), { card: "dedicated", save: null });

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
