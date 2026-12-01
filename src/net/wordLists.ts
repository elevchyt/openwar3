// The word filter's lists, as the app ships them (src/net/words/README.md). Apart from
// wordFilter.ts because `?raw` is the bundler's: the headless tests compile wordFilter.ts alone
// and read the same files off the disk.
import bad from "./words/badwords.txt?raw";
import allowed from "./words/allowedwords.txt?raw";
import positive from "./words/positivewords.txt?raw";
import nouns from "./words/nouns.txt?raw";
import { loadWordLists } from "./wordFilter";

loadWordLists({ bad, allowed, positive, nouns });
