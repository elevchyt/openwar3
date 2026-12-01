# Word lists

Plain text, one entry per line, read by [`../wordFilter.ts`](../wordFilter.ts) and bundled by
[`../wordLists.ts`](../wordLists.ts). Edit a list and rebuild; nothing is generated from it.

| File | What it is |
|---|---|
| `badwords.txt` | What a name or a message may not say. Any case; a space or a hyphen inside an entry matches either; a `*` at either end matches the rest of the word (`*fuck*`, `cunt*`); a `[i1!]` is any of those characters, one or more of them (`n[i1!l][g96][e3u]r`); without one the entry is a whole word, so `ass` leaves "grass" alone. |
| `allowedwords.txt` | Ordinary words and names a `*` in the list above would otherwise catch (`fitt*` and "fitting", `cock*` and "cockpit"). |
| `positivewords.txt`, `nouns.txt` | A refused name becomes one of each: "WarmTheory". Every word in them is used, so a word no name should carry is taken out of the file. |
