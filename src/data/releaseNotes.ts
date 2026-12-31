// The release notes, as GitHub has them: what the changelog window shows (ui/changelogDialog.ts).
//
// They are read from the public releases API, newest first, a page at a time and only as far back as
// the player goes, and kept for the launch: an address may ask 60 times an hour without signing in.
// Nothing about the player is sent.

export const REPO_URL = "https://github.com/elevchyt/openwar3";
const RELEASES_API = "https://api.github.com/repos/elevchyt/openwar3/releases";
const PAGE = 20;

export interface Release {
  version: string; // "0.4.85"
  date: Date;
  notes: string; // GitHub's markdown
}

/** One line of the notes: a heading, a bullet (`depth` 0 is the outer one) or plain words. `text`
 *  carries the game's own colour markup, for `wc3ToHtml`. */
export interface NoteLine {
  kind: "head" | "sub" | "item" | "text";
  depth: number;
  text: string;
}

const BOLD = "|cffffffff";

/** The markdown a release is written in (headings, bullets, bold, code, links), as lines. */
export function noteLines(markdown: string): NoteLine[] {
  const out: NoteLine[] = [];
  /** Whether the next line of words carries on the one above it, as markdown wraps. */
  let open = false;
  for (const raw of markdown.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim() || /^\s*([-*_]\s*){3,}$/.test(line)) { open = false; continue; }
    const head = /^\s*(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    // A line that is nothing but bold words is a heading too: the older releases have no `##`.
    const bold = /^\*\*([^*]+)\*\*:?$/.exec(line.trim());
    if (head || bold) {
      out.push({ kind: head && head[1].length > 2 ? "sub" : "head", depth: 0, text: plain(head ? head[2] : bold![1]) });
      open = false;
      continue;
    }
    const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) out.push({ kind: "item", depth: Math.min(2, Math.floor(item[1].length / 2)), text: inline(item[2]) });
    else if (open) out[out.length - 1].text += ` ${inline(line.trim())}`;
    else out.push({ kind: "text", depth: 0, text: inline(line.trim()) });
    open = true;
  }
  return out;
}

/** A line's words with a link as its caption, a picture gone, and no `|` left to be read as colour. */
const words = (s: string): string =>
  s.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\|/g, "¦");
const plain = (s: string): string => words(s).replace(/\*\*|__/g, "");
const inline = (s: string): string =>
  words(s).replace(/(\*\*|__)(.+?)\1/g, (_, __, b: string) => `${BOLD}${b}|r`).replace(/(^|[\s(])[*_]([^*_\s][^*_]*)[*_](?=$|[\s).,;:!?])/g, "$1$2");

/** Read one row of the API's answer; a draft or a pre-release is nobody's version. */
function release(row: { tag_name?: string; published_at?: string; body?: string | null; draft?: boolean; prerelease?: boolean }): Release | null {
  if (row.draft || row.prerelease || !row.tag_name) return null;
  return { version: row.tag_name.replace(/^v/, ""), date: new Date(row.published_at ?? 0), notes: row.body ?? "" };
}

const releases: Release[] = [];
let page = 0;
let ended = false;
let loading: Promise<void> | null = null;

/** The releases read so far, newest first. */
export const loadedReleases = (): readonly Release[] => releases;
/** Are there older ones still to read? */
export const olderReleases = (): boolean => !ended;

/** Read the next page of older releases. Rejects when GitHub cannot be reached. */
export function loadMoreReleases(): Promise<void> {
  if (ended) return Promise.resolve();
  loading ??= (async () => {
    const res = await fetch(`${RELEASES_API}?per_page=${PAGE}&page=${page + 1}`, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const rows = (await res.json()) as Parameters<typeof release>[0][];
    page++;
    ended = rows.length < PAGE;
    for (const row of rows) {
      const r = release(row);
      if (r && !releases.some((x) => x.version === r.version)) releases.push(r);
    }
  })().finally(() => { loading = null; });
  return loading;
}
