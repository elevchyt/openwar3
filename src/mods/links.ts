// Reading a pasted mod link (Options → Mods → Import): which site it is, what the mod is probably
// called, and whether the address is the ARCHIVE itself or a PAGE the player has to press a
// download button on. Pure, and never fetches anything.
//
// The page/file split is the whole of it. Nexus Mods wants a signed-in member, and Mod DB, Nexus
// and the Hive Workshop all refuse automated requests, so a link there can only be opened for the
// player (the way Download Maps opens wc3maps, electron/mapSitesView.mjs) and the archive caught
// as their own download arrives.

export interface ModLink {
  url: string;
  site: string;
  /** A first guess at the mod's name, from the address alone. */
  name: string;
  /** `file`: the address is the archive. `page`: the player picks the file on the site. */
  kind: "file" | "page";
}

const SITES: ReadonlyArray<{ host: string; site: string }> = [
  { host: "nexusmods.com", site: "Nexus Mods" },
  { host: "moddb.com", site: "Mod DB" },
  { host: "hiveworkshop.com", site: "Hive Workshop" },
  { host: "drive.google.com", site: "Google Drive" },
];

export const MOD_ARCHIVES = [".zip", ".7z", ".rar"] as const;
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
  if (url.protocol !== "https:" || !url.hostname.includes(".")) return null;
  const host = url.hostname.toLowerCase();
  const known = SITES.find((s) => host === s.host || host.endsWith(`.${s.host}`));
  const leaf = url.pathname.split("/").filter(Boolean).pop() ?? "";
  const kind = ARCHIVE.test(leaf) ? "file" : "page";
  return { url: url.href, site: known?.site ?? host.replace(/^www\./, ""), name: modNameFrom(leaf) || known?.site || host, kind };
}

/** "warcraft-3-classic-hd.18" → "Warcraft 3 Classic HD"; "kenshin_lab_v1.01.7z" → "Kenshin Lab v1.01".
 *  Empty for an address whose last part is only a number or an id (Nexus, Google Drive). */
export function modNameFrom(leaf: string): string {
  let s = leaf;
  try { s = decodeURIComponent(leaf); } catch { /* a stray % — read it as it stands */ }
  if (ARCHIVE.test(s)) s = s.replace(ARCHIVE, "");
  else s = s.replace(/\.\d+$/, ""); // Hive's own id on the end of a slug
  s = s.replace(/[-_+]+/g, " ").trim();
  if (!/[a-z]{3}/i.test(s) || /^(view|edit|download|file)$/i.test(s)) return "";
  return s.replace(/\b(?!v\d)[a-z]/g, (c) => c.toUpperCase()).replace(/\bHd\b/g, "HD");
}
