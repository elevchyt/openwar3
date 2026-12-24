// What a PASTED LINK actually downloads — the load gate's "Download from a link" (issue #496,
// electron/downloadInstall.mjs). A share link is a web page ABOUT a file on every one of these
// hosts, so each is turned into the request that answers with the bytes.
//
// There is deliberately no link in here. The player brings their own; OpenWar3 ships none, names
// none and suggests none (AGENTS.md, "OpenWar3 never supplies the game").
//
// `node:http(s)` rather than `fetch`, because the 32-bit Linux shell is Electron 18 and its Node
// has none (docs/linux.md).

import http from "node:http";
import https from "node:https";
import { createDecipheriv } from "node:crypto";

/** What 7-Zip opens (electron/unpackWorker.cjs) and a player might have zipped a game folder into. */
export const ARCHIVE = /\.(zip|zipx|rar|7z|tar|tgz|gz|tbz2?|bz2|txz|xz|zst|iso|img|cab|001)$/i;
/** …but not the SECOND and later volumes of a split one: 7-Zip opens the first and finds the rest. */
const LATER_VOLUME = /\.part0*(?:[2-9]|[1-9]\d+)\.rar$/i;
export const isArchive = (name) => ARCHIVE.test(name) && !LATER_VOLUME.test(name);

/** Some hosts (MediaFire) answer a client that names no browser with nothing useful. Generic. */
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
/** No byte for this long is a dead connection. */
const STALL_MS = 60_000;

/** One request, redirects followed. Resolves at the HEADERS, with the body still to be read. */
export function request(url, { method = "GET", headers = {}, body, signal } = {}, hops = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new Error("That is not a link.")); }
    if (u.protocol !== "https:" && u.protocol !== "http:") return reject(new Error("That is not a link."));
    const req = (u.protocol === "https:" ? https : http).request(u, {
      // Said HERE and not only by `setTimeout`: Node's shared agent brings a timeout of its own, five
      // seconds, and the Internet Archive takes longer than that to answer.
      timeout: STALL_MS,
      method, signal, headers: { "user-agent": USER_AGENT, "accept-encoding": "identity", ...headers },
    }, (res) => {
      const to = res.headers.location;
      if (to && [301, 302, 303, 307, 308].includes(res.statusCode)) {
        res.resume();
        if (hops >= 10) return reject(new Error("That link redirects in circles."));
        const next = [307, 308].includes(res.statusCode) ? { method, headers, body, signal } : { headers, signal };
        return resolve(request(new URL(to, u).href, next, hops + 1));
      }
      resolve({ status: res.statusCode, headers: res.headers, body: res, url: u.href });
    });
    req.on("timeout", () => req.destroy(new Error("The server stopped answering.")));
    req.on("error", reject);
    req.end(body);
  });
}

/** A small text answer (a page, some JSON), cut off at `limit`. */
export async function readText(res, limit = 8 << 20) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    chunks.push(chunk);
    if ((size += chunk.length) >= limit) break;
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function getJson(url, opts) {
  const res = await request(url, opts);
  const text = await readText(res, 64 << 20);
  try { return JSON.parse(text); } catch { throw new Error(`The site gave no usable answer (${res.status}).`); }
}

/** Of a shared FOLDER's files, the one that is the game: an archive, one that says so by name
 *  before one that does not, then the biggest. */
export function bestArchive(files) {
  const named = (f) => (/warcraft|war3|wc3|w3x|frozen/i.test(f.name) ? 1 : 0);
  return files.filter((f) => isArchive(f.name)).sort((a, b) => named(b) - named(a) || (b.size || 0) - (a.size || 0))[0] ?? null;
}
const NO_ARCHIVE = "There is no archive (.zip, .rar, .7z…) in that shared folder.";

const entities = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const encodePath = (p) => p.split("/").map(encodeURIComponent).join("/");

// ─── Internet Archive ──────────────────────────────────────────────────────────────────────────
// An item's page lists files; `metadata/<id>` is that list as JSON. An item holding the game as
// loose files has no archive to pick, and `compress/<id>` is the item zipped by the site.
async function internetArchive(u, signal) {
  const [, kind, id, ...rest] = u.pathname.split("/");
  if (!/^(details|download|compress|embed)$/.test(kind ?? "") || !id) return null;
  const file = rest.filter(Boolean).map(decodeURIComponent).join("/");
  // A link straight to a file, or to the site's own zip of the item, is already the download.
  if (kind === "compress" || (kind === "download" && isArchive(file))) return { url: u.href, name: file || `${id}.zip` };
  const item = await getJson(`https://archive.org/metadata/${encodeURIComponent(id)}`, { signal });
  const files = (item.files ?? []).map((f) => ({ name: f.name, size: Number(f.size) }));
  if (!files.length) throw new Error("The Internet Archive has no such item.");
  const best = files.find((f) => f.name === file && isArchive(file)) ?? bestArchive(files);
  if (best) return { url: `https://archive.org/download/${encodeURIComponent(id)}/${encodePath(best.name)}`, name: best.name };
  return { url: `https://archive.org/compress/${encodeURIComponent(id)}`, name: `${id}.zip` };
}

// ─── Google Drive ──────────────────────────────────────────────────────────────────────────────
// `confirm=t` steps past the "too large to scan for viruses" page Drive puts before a big file.
const driveFile = (id, key) =>
  `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t${key ? `&resourcekey=${encodeURIComponent(key)}` : ""}`;

async function googleDrive(u, signal) {
  const key = u.searchParams.get("resourcekey");
  const folder = /\/folders\/([\w-]{10,})/.exec(u.pathname)?.[1];
  if (folder) {
    const page = await readText(await request(`https://drive.google.com/embeddedfolderview?id=${folder}${key ? `&resourcekey=${encodeURIComponent(key)}` : ""}#list`, { signal }));
    const files = [...page.matchAll(/\/file\/d\/([\w-]{10,})[\s\S]*?flip-entry-title">([^<]*)</g)].map((m) => ({ id: m[1], name: entities(m[2]) }));
    const best = bestArchive(files);
    if (!best) throw new Error(NO_ARCHIVE);
    return { url: driveFile(best.id), name: best.name };
  }
  const id = /\/file\/(?:u\/\d+\/)?d\/([\w-]{10,})/.exec(u.pathname)?.[1] ?? u.searchParams.get("id");
  if (!id || !/^[\w-]{10,}$/.test(id)) throw new Error("That is not a link to a Google Drive file.");
  return { url: driveFile(id, key) };
}

// ─── MediaFire ─────────────────────────────────────────────────────────────────────────────────
// The file's page carries the real address on its Download button, sometimes base64'd into
// `data-scrambled-url`. It is minted per visit, so it is read again on every attempt.
async function mediaFire(u, signal) {
  if (/^download\d*\./.test(u.hostname)) return { url: u.href };
  let page = u.href;
  const folder = /^\/folder\/(\w+)/.exec(u.pathname)?.[1];
  if (folder) {
    const list = await getJson(`https://www.mediafire.com/api/1.5/folder/get_content.php?folder_key=${folder}&content_type=files&chunk_size=1000&response_format=json`, { signal });
    const files = (list.response?.folder_content?.files ?? []).map((f) => ({ name: f.filename, size: Number(f.size), page: f.links?.normal_download }));
    const best = bestArchive(files);
    if (!best?.page) throw new Error(NO_ARCHIVE);
    page = best.page;
  }
  const res = await request(page, { signal });
  if (!(res.headers["content-type"] ?? "").includes("text/html")) { res.body.destroy(); return { url: page }; }
  const html = await readText(res);
  const button = /<a\b[^>]*\bid="downloadButton"[^>]*>/i.exec(html)?.[0] ?? "";
  const scrambled = /data-scrambled-url="([^"]+)"/.exec(button)?.[1];
  const url = scrambled ? Buffer.from(scrambled, "base64").toString("utf8") : entities(/\bhref="(https?:\/\/[^"]+)"/.exec(button)?.[1] ?? "");
  if (!/^https?:\/\//.test(url)) throw new Error("MediaFire has no download at that link. It may have been removed, or need a password.");
  return { url };
}

// ─── MEGA ──────────────────────────────────────────────────────────────────────────────────────
// Files are encrypted and the key is the part of the link after the `#`, which never leaves this
// machine. A 32-byte file key folds into an AES-128 key (its halves XORed) and a CTR nonce (bytes
// 16–24); the file's own MAC is not checked, because the archive's CRCs are. A folder's key opens
// each of its files' keys (AES-ECB) and names (AES-CBC under the folded key).
const b64 = (s) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
const foldKey = (k) => Buffer.from(k.subarray(0, 16).map((v, i) => v ^ k[i + 16]));
const MEGA_ERRORS = { "-9": "MEGA has no file at that link.", "-16": "MEGA has blocked that link.", "-17": "MEGA's download limit is used up. Try again later.", "-18": "MEGA is busy. Try again later." };

async function megaApi(command, folder, signal) {
  const answer = await getJson(`https://g.api.mega.co.nz/cs?id=${Date.now() % 1e9}${folder ? `&n=${folder}` : ""}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify([command]), signal });
  const one = Array.isArray(answer) ? answer[0] : answer;
  const code = typeof one === "number" ? one : one?.e;
  if (code) throw new Error(MEGA_ERRORS[code] ?? `MEGA refused that link (${code}).`);
  return one;
}

/** The two halves MEGA's CTR stream needs, and the decipher that starts `offset` bytes in. */
export const megaCipher = (key) => (offset) => {
  const iv = Buffer.alloc(16);
  key.copy(iv, 0, 16, 24);
  iv.writeBigUInt64BE(BigInt(Math.floor(offset / 16)), 8);
  const d = createDecipheriv("aes-128-ctr", foldKey(key), iv);
  if (offset % 16) d.update(Buffer.alloc(offset % 16));
  return d;
};

function megaName(attributes, key) {
  try {
    const d = createDecipheriv("aes-128-cbc", foldKey(key), Buffer.alloc(16)).setAutoPadding(false);
    const text = Buffer.concat([d.update(b64(attributes)), d.final()]).toString("utf8");
    return JSON.parse(text.slice(4, text.lastIndexOf("}") + 1)).n ?? "";
  } catch { return ""; }
}

async function mega(u, signal) {
  const old = /^#(F?)!([\w-]+)!([\w-]+)/.exec(u.hash);
  const now = /^\/(file|folder)\/([\w-]+)/.exec(u.pathname);
  const isFolder = old ? !!old[1] : now?.[1] === "folder";
  const id = old?.[2] ?? now?.[2];
  const key = b64(old?.[3] ?? /^#([\w-]+)/.exec(u.hash)?.[1] ?? "");
  if (!id) throw new Error("That is not a link to a MEGA file.");
  if (key.length !== (isFolder ? 16 : 32)) throw new Error("That MEGA link is missing its key: copy the whole link, with the part after the #.");
  if (!isFolder) {
    const f = await megaApi({ a: "g", g: 1, ssl: 2, p: id }, null, signal);
    return { url: f.g, name: megaName(f.at, key), size: f.s, decipher: megaCipher(key) };
  }
  const wanted = /\/file\/([\w-]+)/.exec(u.hash)?.[1];
  const { f: nodes = [] } = await megaApi({ a: "f", c: 1, r: 1, ca: 1 }, id, signal);
  const files = [];
  for (const n of nodes) {
    const enc = n.t === 0 && b64(String(n.k).split("/")[0].split(":")[1] ?? "");
    if (!enc || enc.length !== 32) continue;
    const d = createDecipheriv("aes-128-ecb", key, null).setAutoPadding(false);
    const fileKey = Buffer.concat([d.update(enc), d.final()]);
    files.push({ handle: n.h, name: megaName(n.a, fileKey), size: n.s, key: fileKey });
  }
  const best = files.find((f) => f.handle === wanted) ?? bestArchive(files);
  if (!best) throw new Error(NO_ARCHIVE);
  const f = await megaApi({ a: "g", g: 1, ssl: 2, n: best.handle }, id, signal);
  return { url: f.g, name: best.name, size: f.s, decipher: megaCipher(best.key) };
}

// ─── The rest ──────────────────────────────────────────────────────────────────────────────────
function dropbox(u) {
  const direct = new URL(u);
  direct.searchParams.set("dl", "1");
  return { url: direct.href };
}

function pixeldrain(u) {
  const id = /^\/(?:u|api\/file)\/(\w+)/.exec(u.pathname)?.[1];
  if (!id) throw new Error("That is not a link to a Pixeldrain file.");
  return { url: `https://pixeldrain.com/api/file/${id}?download` };
}

const HOSTS = [
  [/(^|\.)archive\.org$/, "the Internet Archive", internetArchive],
  [/^(drive|docs|drive\.usercontent)\.google\.com$/, "Google Drive", googleDrive],
  [/(^|\.)mediafire\.com$/, "MediaFire", mediaFire],
  [/(^|\.)mega(\.co)?\.nz$|(^|\.)mega\.io$/, "MEGA", mega],
  [/(^|\.)dropbox\.com$/, "Dropbox", dropbox],
  [/(^|\.)pixeldrain\.com$/, "Pixeldrain", pixeldrain],
];
/** Sites whose download needs a browser session, named so the player is not left guessing. */
const BROWSER_ONLY = [
  [/(^|\.)(1drv\.ms|onedrive\.live\.com|sharepoint\.com)$/, "OneDrive"],
  [/(^|\.)gofile\.io$/, "Gofile"],
  [/(^|\.)1fichier\.com$/, "1fichier"],
];

/** Read what the player typed: a URL, with or without its `https://`. */
export function parseLink(link) {
  const text = String(link ?? "").trim();
  if (/^magnet:/i.test(text)) throw new Error("Torrents are not supported. Paste a link to an archive.");
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if ((u.protocol === "https:" || u.protocol === "http:") && /\.|^localhost$/.test(u.hostname)) return u;
  } catch { /* said below */ }
  throw new Error("That is not a link.");
}

/**
 * Turn a pasted link into its download: `{ host, url, name?, size?, decipher? }`. Asked again for
 * every reconnect, since most of these hosts mint an address that expires.
 */
export async function resolveLink(link, signal) {
  const u = parseLink(link);
  const refused = BROWSER_ONLY.find(([re]) => re.test(u.hostname));
  if (refused) throw new Error(`${refused[1]} links only open in a browser. Download it there, unpack it, then choose the folder.`);
  const known = HOSTS.find(([re]) => re.test(u.hostname));
  const found = known && (await known[2](u, signal));
  return { host: known?.[1] ?? u.hostname, ...(found ?? { url: u.href }) };
}
