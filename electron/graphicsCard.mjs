// WHICH GRAPHICS CARD DRAWS THE GAME: Options → Video → "Graphics Card" (src/data/options.ts).
//
// A laptop with two hands a program its integrated chip unless told otherwise, and Chromium
// does the same. Found on a Ryzen 7 7735HS with an RTX 3050 the game never used: in a fight of 32
// against 32 the built-in Radeon 680M drew 95 fps at 97-100 % load and the RTX 3050 132-137.
//
// Like the renderer and vsync this is a LAUNCH switch, so the shell keeps it (settings.json
// `graphicsCard`), and it differs by system:
//
//  · Windows and macOS: `force_high_performance_gpu` / `force_low_power_gpu`, which Electron
//    documents for exactly this ("when there are multiple GPUs available"). Not measured by us.
//  · Linux has no switch: those two are ignored there (tried, Electron 44 on X11). Chromium's
//    OpenGL gets the card that drives the screen, and NVIDIA's own way round that
//    (`__NV_PRIME_RENDER_OFFLOAD` + `__GLX_VENDOR_LIBRARY_NAME`) leaves it with no WebGL at all,
//    "Invalid visual ID requested"; so does `DRI_PRIME=1`. Drawing through VULKAN works, because
//    ANGLE takes a dedicated card there by itself, and it needs no environment variable, so no
//    second launch. All three features are wanted: `use-angle=vulkan` alone loses the context.
//
// So on Linux the integrated chip IS the ordinary launch, and only a machine whose screen is
// driven by it has anything to choose: a desktop's dedicated card is used already.
//
// OURS, not the game's: Direct3D 8 took the system's first adapter.

import { readFileSync, readdirSync, realpathSync } from "node:fs";

/** What may be saved. `auto` is the system's own choice, and the default. */
export const GRAPHICS_CARDS = ["auto", "integrated", "dedicated"];

const NVIDIA = 0x10de, AMD = 0x1002, INTEL = 0x8086;
/** The makers worth listing. Anything else a system reports as a "GPU" is a virtual display, a
 *  server's management chip or Microsoft's software one, and is not a card to choose. */
const MAKERS = { [NVIDIA]: "NVIDIA", [AMD]: "AMD", [INTEL]: "Intel" };

/**
 * The two cards to choose between, `{ integrated, dedicated }` by maker, or null when there is
 * nothing to choose. A maker is "" when it cannot be told which card is whose: the switches go by
 * ROLE, so a wrong name would be worse than none.
 *
 * `devices` is Electron's `app.getGPUInfo("basic")).gpuDevice`.
 */
export function cardsFromInfo(devices) {
  const seen = new Map();
  for (const d of devices ?? []) {
    if (MAKERS[d.vendorId]) seen.set(`${d.vendorId}:${d.deviceId}`, d.vendorId);
  }
  const makers = [...seen.values()];
  if (makers.length < 2) return null;
  const others = makers.filter((m) => m !== NVIDIA);
  // NVIDIA makes no integrated chip for a PC, so beside one other card both names are certain.
  if (makers.length === 2 && others.length === 1) return { integrated: MAKERS[others[0]], dedicated: "NVIDIA" };
  return { integrated: "", dedicated: "" };
}

const DRM = "/sys/class/drm";

/** Linux: the same question asked of the kernel, which also says which card drives the screen, and
 *  answers before `ready` (the switches are set before then). */
export function cardsFromSys(fs = { readdirSync, readFileSync, realpathSync }) {
  const hex = (path) => {
    try { return Number(fs.readFileSync(path, "utf8").trim()); } catch { return NaN; }
  };
  let names;
  try { names = fs.readdirSync(DRM).filter((n) => /^card\d+$/.test(n)); } catch { return null; }
  const cards = [];
  for (const name of names) {
    let path;
    try { path = fs.realpathSync(`${DRM}/${name}/device`); } catch { continue; }
    const vendor = hex(`${path}/vendor`);
    if (!MAKERS[vendor]) continue;
    // Intel's integrated chip is always 00:02.0. AMD's sits straight on the processor's bridge
    // (vendor 1022, AMD the processor maker), while its dedicated cards since Navi stand behind a
    // PCIe switch of their own (vendor 1002, the graphics side). An older AMD card reads as
    // integrated, and then there is simply nothing offered.
    const parent = path.slice(0, path.lastIndexOf("/"));
    const integrated = vendor === INTEL ? path.endsWith("/0000:00:02.0") : vendor === AMD && hex(`${parent}/vendor`) !== AMD;
    cards.push({ vendor, integrated, screen: hex(`${path}/boot_vga`) === 1 });
  }
  const screen = cards.find((c) => c.screen);
  const dedicated = cards.find((c) => !c.integrated);
  if (!screen?.integrated || !dedicated) return null;
  return { integrated: MAKERS[screen.vendor], dedicated: MAKERS[dedicated.vendor] };
}

/** The Chromium switches, `[name, value?]`, that start the game on `choice`. */
export function cardSwitches(choice, platform = process.platform) {
  if (choice !== "integrated" && choice !== "dedicated") return [];
  if (platform !== "linux") return [[choice === "dedicated" ? "force_high_performance_gpu" : "force_low_power_gpu"]];
  if (choice === "integrated") return [];
  return [["use-angle", "vulkan"], ["enable-features", "Vulkan,DefaultANGLEVulkan,VulkanFromANGLE"]];
}

/**
 * What this launch uses, and what to write down for the next. A newly chosen card is on TRIAL
 * (`graphicsCardTrial`): "new" when it is saved, "started" by the launch that tries it, gone once
 * the main menu is up. A launch that finds "started" follows one that never got there, so it goes
 * back to the system's choice. Once a card has worked it is not tried again: a player who closes
 * the game while it loads keeps his card.
 */
export function startCard(saved) {
  const choice = GRAPHICS_CARDS.includes(saved.graphicsCard) ? saved.graphicsCard : "auto";
  if (choice === "auto") return { card: "auto", save: null };
  if (saved.graphicsCardTrial === "started") return { card: "auto", save: { graphicsCard: "auto", graphicsCardTrial: undefined } };
  return { card: choice, save: saved.graphicsCardTrial === "new" ? { graphicsCardTrial: "started" } : null };
}
