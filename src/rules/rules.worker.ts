// THE RULES THREAD (docs/rules-thread.md): the match, played whole on a thread of its own, with
// the page as its one LAN client. Nothing of the engine may be imported before `installNoPage`
// has run, since much of it looks at the page as it loads: hence the import inside `start`.

import { installNoPage } from "./noPage";
import type { FromRules, RulesFiles, RulesStart, ToRules } from "./messages";

const post = (m: FromRules): void => (self as unknown as { postMessage(m: unknown): void }).postMessage(m);

type Hosted = Awaited<ReturnType<typeof import("./hosted")["hostMatch"]>>;
let hosted: Hosted | null = null;
/** What the page said before the match stood. */
const early: ToRules[] = [];
let gotFiles: (f: RulesFiles) => void = () => {};
const files = new Promise<RulesFiles>((r) => (gotFiles = r));

async function start(m: RulesStart): Promise<void> {
  try {
    installNoPage(m.storage, m.window, (key, value) => post({ k: "tell", what: "store", args: [key, value] }));
    const { hostMatch } = await import("./hosted");
    hosted = await hostMatch(m, post, files);
    for (const e of early.splice(0)) hosted.take(e);
    post({ k: "ready" });
  } catch (err) {
    console.error("[rules]", err);
    post({ k: "failed", why: String((err as Error)?.stack ?? err) });
  }
}

self.onmessage = (e: MessageEvent<ToRules>): void => {
  const m = e.data;
  if (m.k === "start") void start(m);
  else if (m.k === "files") gotFiles(m);
  else if (hosted) hosted.take(m);
  else early.push(m);
};
