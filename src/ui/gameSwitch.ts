import { edition, type Edition } from "../data/edition";
import { gameMods, gameName, playedGame } from "../mods/games";
import type { ModFiles } from "../mods/files";
import { blpToCanvas } from "../render/blputil";
import { ModsDataSource } from "../vfs/mods";
import type { DataSource } from "../vfs/types";
import { openContextMenu } from "./contextMenu";
import { setGameTip } from "./gameTip";
import { parseWar3Skins } from "../data/war3skins";
import { decodeGameText } from "../vfs/gameText";

// The main menu's square beside Single Player, once a whole-GAME mod is switched on in Options →
// Mods (mods/games.ts): it wears the emblem of the game being PLAYED with a small arrow, and opens a
// list of them, the two editions first. With no such mod it stays the edition button it was, one
// press to the other edition (ui/fdfMainMenu.ts), and nothing here runs.
//
// The list is the one right-click menu (ui/contextMenu.ts); layout A of the two shown to the developer.

/** What the player picked: an edition of the game's own, or a mod's id with the edition under it. */
export type PickGame = (edition: Edition, mod: string | null) => void;

const EDITIONS: ReadonlyArray<{ id: Edition; name: string; face: string }> = [
  { id: "tft", name: "The Frozen Throne", face: "UI\\Widgets\\Glues\\GlueScreen-TFT-EditionButton-up.blp" },
  { id: "roc", name: "Reign of Chaos", face: "UI\\Widgets\\Glues\\GlueScreen-ROC-EditionButton-up.blp" },
];
const OWN_RACES = new Set(["main", "default", "human", "orc", "nightelf", "undead"]);
/** How much of an emblem's edge is its button's own frame. */
const EMBLEM_CROP = 0.12;
/** …and of a command button's. */
const ICON_CROP = 0.07;

const pictures = new Map<string, string>();

function picture(vfs: DataSource, path: string, crop: number): string {
  const bytes = vfs.rawBytes(path);
  const from = bytes && blpToCanvas(bytes);
  if (!from) return "";
  const cut = from.width * crop;
  const to = document.createElement("canvas");
  to.width = to.height = 128;
  to.getContext("2d")?.drawImage(from, cut, cut, from.width - 2 * cut, from.height - 2 * cut, 0, 0, 128, 128);
  return to.toDataURL();
}

/** A mod's picture is out of the mod: the worker of the first race it adds, else its initials. */
function modPicture(vfs: DataSource, mod: ModFiles): string {
  const had = pictures.get(mod.id);
  if (had !== undefined) return had;
  const files = new ModsDataSource(vfs, [mod], true);
  const skins = files.rawBytes("UI\\war3skins.txt");
  let out = "";
  for (const [race, keys] of skins ? parseWar3Skins(decodeGameText(skins)) : []) {
    const icon = OWN_RACES.has(race.toLowerCase()) ? undefined : [...keys].find(([k]) => k.toLowerCase() === "idlepeon")?.[1];
    if (icon && (out = picture(files, icon, ICON_CROP))) break;
  }
  out ||= initials(mod.title);
  pictures.set(mod.id, out);
  return out;
}

function initials(title: string): string {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  if (!g) return "";
  g.fillStyle = "#0a1240";
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = "#fcd312";
  g.font = `62px ${getComputedStyle(document.body).getPropertyValue("--game-font") || "serif"}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const words = title.split(/[^\p{L}\p{N}]+/u).filter((w) => /^\p{Lu}/u.test(w));
  g.fillText((words.length > 1 ? words[0][0] + words[words.length - 1][0] : title.slice(0, 2)).toUpperCase(), 64, 68);
  return c.toDataURL();
}

/** Turn a built edition button into the list's, on every build of the menu. */
export function dressGameSwitch(button: HTMLElement, vfs: DataSource): void {
  const mod = playedGame();
  const own = EDITIONS.find((e) => e.id === edition());
  const face = document.createElement("div");
  face.className = "ow3-game-face";
  face.style.backgroundImage = `url(${mod ? modPicture(vfs, mod) : own ? picture(vfs, own.face, EMBLEM_CROP) : ""})`;
  const arrow = document.createElement("div");
  arrow.className = "ow3-game-arrow";
  button.append(face, arrow);
  setGameTip(button, gameName());
}

export function openGameSwitch(button: HTMLElement, vfs: DataSource, onPick: PickGame): void {
  const now = playedGame();
  const at = button.getBoundingClientRect();
  openContextMenu(at.right, at.bottom, {
    title: "Play",
    items: [
      ...EDITIONS.map((e) => ({
        label: e.name, icon: picture(vfs, e.face, EMBLEM_CROP), checked: !now && edition() === e.id, onPick: () => onPick(e.id, null),
      })),
      // Both whole games there are to go by are built on the expansion, as every map since 2003 is.
      ...gameMods().map((m) => ({
        label: m.title, icon: modPicture(vfs, m), checked: now?.id === m.id, onPick: () => onPick("tft", m.id),
      })),
    ],
  }, "right");
}
