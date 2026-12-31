// Headless check of the changelog's reader (src/data/releaseNotes.ts): the markdown a release is
// written in, old and new, as the lines the window draws, and reading GitHub's list page by page.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { noteLines, loadMoreReleases, loadedReleases, olderReleases } = require(join(REPO, ".sim-build", "src", "data", "releaseNotes.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
const lines = (md) => noteLines(md).map((l) => `${l.kind}${l.depth || ""}:${l.text}`);

check("headings, bullets and bold", lines("Two new options.\n\n## Interface\r\n- **HUD Scale**, on `Options`, is new.\r\n### More\n  - nested"),
  ["text:Two new options.", "head:Interface", "item:|cffffffffHUD Scale|r, on Options, is new.", "sub:More", "item1:nested"]);
check("a line of bold words alone is a heading (the older releases)", lines("**Fixes**\n- one\n* two"), ["head:Fixes", "item:one", "item:two"]);
check("a wrapped line is one line", lines("- one\n  goes on\n\nnew"), ["item:one goes on", "text:new"]);
check("a link is its caption, a picture and a rule are nothing", lines("See [the docs](https://x.y) ![p](z)\n\n---\n*soft* word"), ["text:See the docs ", "text:soft word"]);
check("no pipe is left to be read as a colour", lines("a |r b"), ["text:a ¦r b"]);
check("a word with underscores or a sum with stars is itself", lines("war3map_w3i and 2 * 3 * 4"), ["text:war3map_w3i and 2 * 3 * 4"]);

(async () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ tag_name: `v0.1.${25 - i}`, published_at: "2026-01-02T00:00:00Z", body: "- x", draft: i === 1, prerelease: i === 2 }));
  const asked = [];
  let down = true;
  globalThis.fetch = async (url) => {
    asked.push(url);
    if (down) return { ok: false, status: 503 };
    const q = new URL(url).searchParams, n = Number(q.get("per_page")), p = Number(q.get("page"));
    return { ok: true, json: async () => rows.slice((p - 1) * n, p * n) };
  };
  check("GitHub down is a refusal", await loadMoreReleases().then(() => "read", (e) => e.message), "GitHub answered 503");
  down = false;
  await Promise.all([loadMoreReleases(), loadMoreReleases()]);
  check("…and the same page is asked for again, once", [asked.length, new URL(asked[1]).searchParams.get("page")], [2, "1"]);
  check("newest first, with no draft and no pre-release", loadedReleases().slice(0, 2).map((r) => r.version), ["0.1.25", "0.1.22"]);
  check("there are older ones", olderReleases(), true);
  await loadMoreReleases();
  check("…until the last page", [olderReleases(), loadedReleases().length, loadedReleases().at(-1).version], [false, 23, "0.1.1"]);
  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log("all ok");
})();
