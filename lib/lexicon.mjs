// Lexicon loading for node. The judging itself lives in judge.mjs, which has no
// node imports so the browser bundle shares it — one judge, not two.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { indexLexicon } from "./judge.mjs";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export { key, occurrences, judgeThing, judgePerson, indexLexicon, judgeSpan, addSiot, dropSiot, baseForms } from "./judge.mjs";

export async function loadLexicon() {
  return indexLexicon(JSON.parse(await readFile(join(ROOT, "data/lexicon.json"), "utf8")));
}
