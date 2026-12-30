// Reading a pasted mod link (Options → Mods → Import Link): which site it is, what the mod is
// probably called, and whether the address can be DOWNLOADED or is a PAGE. Pure: it fetches nothing.
//
// What can be downloaded is what the load gate's own link field takes (electron/downloadLink.mjs,
// which resolves the address): the file hosts, and any address that ends in an archive's name.
// Nexus Mods, Mod DB and the Hive Workshop refuse automated requests, and OneDrive, Gofile and
// 1fichier only work in a browser, so those open in a window for the player to press the site's
// own download button (electron/modIpc.mjs). So does any address we do not know.

export interface ModLink {
  url: string;
  site: string;
  /** A first guess at the mod's name from the address alone, or "" when it says nothing. */
  name: string;
  kind: "file" | "page";
}

const SITES: ReadonlyArray<{ host: string; site: string; file?: true }> = [
  { host: "nexusmods.com", site: "Nexus Mods" },
  { host: "moddb.com", site: "Mod DB" },
  { host: "hiveworkshop.com", site: "Hive Workshop" },
  { host: "drive.google.com", site: "Google Drive", file: true },
  { host: "drive.usercontent.google.com", site: "Google Drive", file: true },
  { host: "mega.nz", site: "MEGA", file: true },
  { host: "mega.co.nz", site: "MEGA", file: true },
  { host: "mediafire.com", site: "MediaFire", file: true },
  { host: "dropbox.com", site: "Dropbox", file: true },
  { host: "pixeldrain.com", site: "Pixeldrain", file: true },
  { host: "archive.org", site: "Internet Archive", file: true },
  { host: "1drv.ms", site: "OneDrive" },
  { host: "onedrive.live.com", site: "OneDrive" },
  { host: "gofile.io", site: "Gofile" },
  { host: "1fichier.com", site: "1fichier" },
];

const ARCHIVE = /\.(zip|7z|rar)$/i;

/** What a pasted link is, or null when it is not a web address at all. */
export function readModLink(text: string): ModLink | null {
  const typed = text.trim();
  if (!typed) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) return null;
  const host = url.hostname.toLowerCase();
  const known = SITES.find((s) => host === s.host || host.endsWith(`.${s.host}`));
  const leaf = url.pathname.split("/").filter(Boolean).pop() ?? "";
  // A file host's address names the file only when it ends as an archive does; the rest is an id.
  const named = !known?.file || ARCHIVE.test(leaf);
  return {
    url: url.href, site: known?.site ?? plain(host.replace(/^www\./, "")),
    name: named ? modNameFrom(leaf) : "", kind: known?.file || (!known && ARCHIVE.test(leaf)) ? "file" : "page",
  };
}

/** "warcraft-3-classic-hd.18" → "Warcraft 3 Classic HD"; "kenshin_lab_v1.01.7z" → "Kenshin Lab v1.01".
 *  Empty for an address whose last part is only a number or an id (a Nexus mod's page). */
export function modNameFrom(leaf: string): string {
  let s = leaf;
  try { s = decodeURIComponent(leaf); } catch { /* a stray % — read it as it stands */ }
  if (/\.\w{2,3}$/.test(s) && !/\.\d+$/.test(s)) s = s.replace(/\.\w{2,3}$/, "").replace(/(-\d+)+-\d{10}$/, ""); // Nexus: mod id, version, upload time
  else s = s.replace(/\.\d+$/, ""); // Hive's own id on the end of a slug
  s = plain(s).replace(/[-_+]+/g, " ").trim();
  if (!/[a-z]{3}/i.test(s) || /^(view|edit|download|file)$/i.test(s)) return "";
  return s.replace(/\b(?!v\d)[a-z]/g, (c) => c.toUpperCase()).replace(/\bHd\b/g, "HD");
}

/** Somebody else's words, on a screen that reads `|cff…` and `|n` as colour and line breaks. */
export const plain = (s: string): string => s.replace(/\|/g, "");
